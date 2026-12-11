/* MEDUZA — viste 3: referenze, costi per categoria, confronto A/B.
   Queste 4 viste chiudono i requisiti espliciti del cliente che l'MVP non mostrava:
   - segmentazione incassi per categoria/singola referenza con margine per centro
   - suddivisione costi per categoria, % sui costi totali, % incidenza sui ricavi
   - due finestre di ricerca distinte per confronto con gli anni precedenti */
(function () {
"use strict";
const M = window.MEDUZA, D = M.D;
const { eur, num, pct, kEur, esc, escA, sum, byDesc, delta, dlHtml, chart, legend, bar, dIT } = M;
const V = window.VIEWS = window.VIEWS || {};
const card = V._card, canvasCard = V._canvasCard, tbl = V._tbl;
/* Permessi di scrittura (D-072). Il LV2 di default vede i numeri ma non imposta i prezzi
 * base, che spostano gli alert di tutti: il campo resta visibile, in sola lettura. Il
 * divieto vero e' in /api/prezzi_base; qui si evita un campo che sembra salvare e non salva. */
const PUO_BASE = M.puo ? M.puo("prezzi_base") : true;
const PUO_PRM = M.puo ? M.puo("promemoria") : true;
const RO_BASE = PUO_BASE ? "" : " readonly";
const RO_PRM = PUO_PRM ? "" : " readonly";
/* NOMI SCELTI DAL CLIENTE (D-207): `nm` traduce il nome di sistema nel nome mostrato; le chiavi (data-*, filtri, API) restano di sistema */
const nm = (liv, voce, padre) => M.nomeVoce(liv, voce, padre);
const categoriaVisibile = (c, m) => M.categoriaArticoliVisibile(c, m);
const rigaVisibileArticoli = r => categoriaVisibile(r.categoria);
const categorieArticoli = r => M.merceoAgg(r).filter(c => categoriaVisibile(c.k, c.macro));
function macroArticoli(cats) {
  // merceoPerMacro aggiunge anche le voci create in Setup, comprese quelle vuote.
  return M.merceoPerMacro(cats).flatMap(m => {
    if (!M.voceArticoliVisibile("macro", m.k)) return [];
    const visibili = m.cats.filter(c => categoriaVisibile(c.k, m.k));
    if (m.cats.length && !visibili.length) return [];
    return visibili.length === m.cats.length ? [m] : [{ ...m, cats: visibili, tot: sum(visibili, c => c.tot), n: sum(visibili, c => c.n) }];
  });
}
const cestinoArticoli = () => M.cestinoVoci().filter(v => !v.scaduto && rigaVisibileArticoli(v));
/* Una richiesta a /api/prezzi_base: la risposta se va bene, un errore con la frase del server se no (401 = sessione scaduta) */
function postPb(corpo) {
  return fetch("/api/prezzi_base", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) })
    .then(function (r) {
      if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
      return r.json().then(function (j) { return { ok: r.ok && j && j.ok, j: j }; });
    }).then(function (e) { if (!e.ok) throw new Error((e.j && e.j.errore) || "salvataggio non riuscito"); return e.j; });
}

/* ============================================================ ARTICOLI */
/* 30/09: via "Incassi per articolo", il segmenta per piatto/categoria/centro, la matrice
   centro x categoria menu e i due grafici del menu, su richiesta del cliente. Leggevano
   D.referenze, che sui dati veri e' vuoto finche' non arriva il POS (D3): erano sezioni
   vuote. Quando il POS ci sara', il codice e' nella storia di git prima di questo commit. */
/* Indice piatto delle referenze del periodo, con il loro posto nell'albero: lo usano Articoli e la
   scheda aperta da fuori (MEDUZA_APRI_ARTICOLO). Ogni referenza ricorda la sua posizione (`_i`):
   filtro fornitore e A→Z leggono nome e fornitori dal dato, non da attributi di testo. */
function indiceArticoli(macro) {
  const indice = [];
  for (const m of macro) for (const c of m.cats) for (const s of c.subs)
    /* Per gruppo, cosi' ogni referenza sa in che gruppo (e zona, D-089) sta: il dettaglio la
       mostra nel percorso e il filtro "sotto-sotto-categoria" la ritrova. */
    for (const g of s.grps) for (const rf of g.refs) {
      rf._i = indice.length;
      indice.push({
        nome: rf.k,
        fornitori: rf.fornitori || [],
        descForn: rf.descForn || null,
        macro: m.k,  emoMacro: M.emoMacro(m.k) || "",
        cat:  c.k,   emoCat:   M.emoCat(c.k)   || "",
        sub:  s.k,   emoSub:   M.emoSub(s.k)   || "",
        grp:  g.k,   emoGrp:   g.k == null ? "" : (M.emoGrp(g.k) || ""),
        /* i nomi mostrati (D-207): breadcrumb e ricerca; le chiavi qui sopra restano di sistema */
        nMacro: nm("macro", m.k), nCat: nm("categoria", c.k), nSub: nm("sottocategoria", s.k, c.k), nGrp: g.k == null ? null : nm("gruppo", g.k),
        zona: rf.zona == null ? null : rf.zona,
        qty: rf.qty,
        unita: rf.unita || "",
        tot: rf.tot,
        ncN: rf.ncN || 0, ncTot: rf.ncTot || 0, ncQty: rf.ncQty || 0,
        righeAll: rf.righeAll || null,
        prezzi: rf.prezzi || [],
        escluse: rf.escluse || [],
        rr: rf._rr || [],
      });
    }
  return indice;
}
/* lo stesso indice per la scelta dei prodotti di Preventivi (D-108) */
V._indiceArticoli = indiceArticoli;
/* le tendine di categoria › sottocategoria › gruppo (e le emoji delle voci nuove) servono anche a Setup (views_setup.js, D-209). Sono
   function declaration: esistono gia' qui, il valore si legge quando Setup le chiede. */
Object.defineProperty(V, "_sp", { configurable: true, get: () => ({ tendineHtml, agganciaTendine, salvaEmojiNuove }) });
V.referenze = function () {
  const r = M.range(0);
  const mb = merceoBlock(r);
  if (!mb) { window._MEDUZA_INDICE = []; return { html: "" }; }
  const h = mb.html;

  /* Esponi l'indice piatto globalmente: V.promemoria lo usa per recuperare cat/sub */
  window._MEDUZA_INDICE = mb.indice;

  let montaAperti;
  return { html: h, dopoRipristino: () => montaAperti?.(), after: function () {
    const mba = merceoAfter(mb);
    /* Aggancia salvataggio base + click dettaglio su tutti gli elementi della card merceologia */
    const merceoCard = document.getElementById(mb.sid) && document.getElementById(mb.sid).closest(".sez, .card");
    if (merceoCard) {
      if (V._pz) V._pz.aggancia(merceoCard);
      agganciaBudgetAlbero(merceoCard);
      riapriZona(merceoCard);
      riapriUnita(merceoCard, mb.coppieUnita);
      riapriPeso(merceoCard, mb.coppiePk);
      agganciaZebra(merceoCard);
      agganciaFisarmonica(merceoCard);
      /* il cestino delle note: clic sulla riga = apre la fattura */
      merceoCard.querySelectorAll("#ar-cestino tr[data-ff-url]").forEach(function (tr) {
        tr.addEventListener("click", function () { window.open(tr.getAttribute("data-ff-url"), "_blank", "noopener,noreferrer"); });
      });
      const selezione = agganciaSelezione(merceoCard, mb.indice, mba.rigaVisibile);
      agganciaZone(merceoCard, mb.coppieZona);
      agganciaCestino(merceoCard);
      agganciaUnita(merceoCard, mb.coppieUnita);
      agganciaPesoLista(merceoCard, mb.coppiePk);
      agganciaBench(merceoCard);
      agganciaRefClick(merceoCard, mb.indice, mba.apriDettaglio);
      mba.avvia(selezione);
      mba.ripristina();
      montaAperti = mba.montaAperti;
    }
  }};
};

/* ======================================== SELEZIONE MULTIPLA: PIU' ARTICOLI IN UN'ALTRA CATEGORIA (D-167) */
/* Richiesta del cliente (22/10): «gli articoli da cambiare di categoria devono potersi selezionare con un flag e il cambio
   si fa una volta sola». Una casella su ogni articolo (e una in cima a ogni tabella: tutti quelli che si vedono) e, appena
   ce n'e' uno spuntato, una barra in basso con le stesse tre tendine dello «Sposta» della scheda. Il salvataggio e' lo
   stesso (`classi_man` di /api/prezzi_base, stesso permesso): per ogni articolo spuntato partono tutte le sue coppie
   descrizione + fornitore, in blocchi da MS_BLOCCO per restare nei tempi di una funzione.
   Si sposta SOLO cio' che si vede: un articolo spuntato e poi nascosto dal filtro (fornitore, categoria) resta dov'e', e la
   barra dice quanti sono. La selezione sopravvive al ridisegno (cambio periodo) finche' gli articoli ci sono ancora. */
const MS_SEL = new Set();        // «nome|fornitore|unita» degli articoli spuntati
const MS_BLOCCO = 40;
let _msMsg = null;               // l'esito dell'ultimo spostamento, mostrato dalla barra dopo il ridisegno
let _msTimer = 0;
const msOn = () => PUO_BASE && window.CLASSI_MAN_OK !== false;
const chiaveSelezione = (nome, forn = "", unita = "") => nome + "|" + forn + "|" + unita;
function msBarraHtml() {
  if (!msOn()) return "";
  return "<div class='ms-barra' data-ms hidden role='region' aria-label='Articoli selezionati'>"
    + "<div class='ms-r1'><b data-ms-n></b><span class='p sm' data-ms-nasc></span>"
    + "<button type='button' class='sa-btn on' data-ms-apri>🗂 Organizza…</button>"
    + ((window.MEDUZA_REPARTI && window.MEDUZA_REPARTI.puo()) ? "<button type='button' class='sa-btn' data-ms-centri>📊 Assegna ai centri…</button>" : "")
    + "<button type='button' class='sa-btn' data-ms-no>Deseleziona</button></div>"
    + "<div class='ms-pan' data-ms-cpan hidden></div>"
    + "<div class='ms-pan' data-ms-pan hidden>"
    + "<div class='ed-r'><div class='ed-c'>" + tendineHtml("") + "</div>"
    + "<div class='ed-az'><button type='button' class='sa-btn on' data-ms-ok style='background:#238636;border-color:#238636;color:#fff'>Salva</button>"
    + "<button type='button' class='sa-btn' data-ms-chiudi>Annulla</button></div></div>"
    + "<div style='display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px'>"
    + "<span class='p sm' data-ms-st></span></div>"
    + "<div class='p sm' style='margin-top:6px'>Vale per le fatture di questi articoli, anche quelle che arriveranno, "
    + "per tutti i dispositivi.</div></div></div>";
}
function agganciaSelezione(card, indice, rigaVisibile) {
  /* La barra nasce dentro la sezione, ma una sezione ha `backdrop-filter` (cruscotto.html, «vetro»): un filtro fa da
     contenitore anche per i figli `position:fixed`, che restavano ancorati al fondo della sezione e non si vedevano (D-170).
     Si sposta nel <body>, fuori da ogni filtro, e si toglie la copia del disegno precedente. */
  document.querySelectorAll("body > .ms-barra").forEach(b => b.remove());
  const barra = card.querySelector("[data-ms]");
  if (!barra) { MS_SEL.clear(); return; }
  document.body.appendChild(barra);
  const q = s => barra.querySelector(s);
  const pan = q("[data-ms-pan]"), st = q("[data-ms-st]");
  let T = null;
  const tutte = () => Array.from(card.querySelectorAll("input[data-sel-k]"));
  const aperta = el => { for (let p = el.parentElement; p && p !== card; p = p.parentElement) if (p.tagName === "DETAILS" && !p.open) return false; return true; };
  const visibile = tr => {
    for (let p = tr; p && p !== card; p = p.parentElement) if (p.hidden || (p.style && p.style.display === "none")) return false;
    return true;
  };
  /* L'indice, non il DOM: la selezione sopravvive anche se la tabella non è stata ancora montata. */
  const chiave = x => chiaveSelezione(x.nome, x.fornitori[0] || "", x.unita);
  if (MS_SEL.size) {
    const presenti = new Set(indice.map(chiave));
    for (const k of MS_SEL) if (!presenti.has(k)) MS_SEL.delete(k);
  }
  const selezionati = (soloVisibili) => MS_SEL.size ? indice.filter((x, i) => MS_SEL.has(chiave(x)) && (!soloVisibili || rigaVisibile(i))) : [];

  function aggiorna(soloTab) {
    const sp = selezionati(false), vis = selezionati(true);
    const nasc = sp.length - vis.length;
    const n = q("[data-ms-n]");
    /* fuori da Articoli (altra scheda, o la scheda e' stata ridisegnata) la barra non si vede: sta nel body, non piu' nella sezione */
    barra.hidden = !(sp.length || _msMsg) || !card.isConnected || !(card.closest("section") || { classList: { contains: () => true } }).classList.contains("on");
    n.textContent = _msMsg || (vis.length === 1 ? "1 articolo selezionato" : vis.length + " articoli selezionati");
    q("[data-ms-nasc]").textContent = nasc ? "(altri " + nasc + " sono nascosti dal filtro e non vengono spostati)" : "";
    q("[data-ms-apri]").hidden = q("[data-ms-no]").hidden = !sp.length;
    q("[data-ms-apri]").disabled = !vis.length;
    if (!sp.length) { pan.hidden = true; const cp = q("[data-ms-cpan]"); if (cp) cp.hidden = true; }
    /* la casella in intestazione: dopo una spunta basta quella della tabella toccata; dopo un filtro o un'apertura, tutte */
    (soloTab ? soloTab.querySelectorAll("input[data-sel-tutti]") : card.querySelectorAll("input[data-sel-tutti]")).forEach(h => {
      if (!aperta(h)) return;                 // le tabelle chiuse non si vedono: il loro conto si rifa' quando si aprono
      const righe = Array.from(h.closest("table").querySelectorAll("tbody input[data-sel-k]")).filter(c => visibile(c.closest("tr")));
      const k = righe.filter(c => c.checked).length;
      h.checked = righe.length > 0 && k === righe.length;
      h.indeterminate = k > 0 && k < righe.length;
    });
  }
  const segna = (c, v) => {
    c.checked = v;
    c.closest("tr").classList.toggle("ms-on", v);
    if (v) MS_SEL.add(c.dataset.selK); else MS_SEL.delete(c.dataset.selK);
  };
  card.addEventListener("change", function (e) {
    const t = e.target;
    if (!t || !t.matches) return;
    if (t.matches("input[data-sel-k]")) { _msMsg = null; segna(t, t.checked); aggiorna(t.closest("table")); }
    else if (t.matches("input[data-sel-tutti]")) {
      _msMsg = null;
      for (const c of t.closest("table").querySelectorAll("tbody input[data-sel-k]")) if (visibile(c.closest("tr"))) segna(c, t.checked);
      aggiorna(t.closest("table"));
    }
  });
  /* i filtri (fornitore, categoria, ricerca) cambiano cio' che si vede: il conto si rifa' dopo di loro */
  let t0 = 0;
  const rifai = e => {
    if (e.type !== "toggle" && !(e.target.closest && e.target.closest(".art-fisso"))) return;     // D-169: non a ogni clic in Articoli
    clearTimeout(t0); t0 = setTimeout(aggiorna, 0);
  };
  ["toggle", "input", "change", "click"].forEach(ev => card.addEventListener(ev, rifai, true));
  /* il cambio di scheda avviene fuori dalla card: lo si ascolta sul menu, e si smette quando la card non c'e' piu' */
  const nav = document.getElementById("nav");
  if (nav) nav.addEventListener("click", function sulNav() {
    if (!card.isConnected) { nav.removeEventListener("click", sulNav); barra.remove(); return; }
    setTimeout(aggiorna, 0);
  });

  q("[data-ms-apri]").onclick = function () {
    pan.hidden = !pan.hidden;
    if (!pan.hidden) { if (!T) T = agganciaTendine(pan, null); T.fuoco(); }
  };
  q("[data-ms-chiudi]").onclick = function () { pan.hidden = true; };
  /* «📊 Assegna ai centri»: la divisione fra centri di costo per tutti i prodotti spuntati (stesse regole del pannello «Centri» della scheda) */
  const bc = q("[data-ms-centri]");
  if (bc) bc.onclick = function () {
    const cpan = q("[data-ms-cpan]");
    if (!cpan.hidden) { cpan.hidden = true; return; }
    pan.hidden = true; cpan.hidden = false;
    const scelti = selezionati(true);
    const coppie = [], viste = new Set();
    for (const x of scelti) for (const [f, ds] of Object.entries(x.descForn || {})) for (const d of ds) {
      const k = M.urChiave(d, f);
      if (!viste.has(k)) { viste.add(k); coppie.push({ descrizione: d, fornitore: f }); }
    }
    const nuovo = cpan.cloneNode(false); cpan.replaceWith(nuovo);
    window.MEDUZA_REPARTI.assegnaGruppo(nuovo, coppie, function (t) { _msMsg = t; nuovo.hidden = true; aggiorna(); });
    nuovo.hidden = false;
  };
  q("[data-ms-no]").onclick = function () { MS_SEL.clear(); for (const c of tutte()) if (c.checked) segna(c, false); aggiorna(); };

  q("[data-ms-ok]").onclick = function () {
    if (!T) return;
    const v = T.leggi();
    if (v.errore) { st.textContent = "⚠ " + v.errore; return; }
    const scelti = selezionati(true);
    const coppie = [], viste = new Set();
    for (const x of scelti) for (const [f, ds] of Object.entries(x.descForn || {})) for (const d of ds) {
      const k = M.urChiave(d, f);
      if (!viste.has(k)) { viste.add(k); coppie.push({ descrizione: d, fornitore: f, k, art: x }); }
    }
    if (!coppie.length) { st.textContent = "⚠ nessuna fattura di questi articoli nel periodo"; return; }
    const dove = viaTesto(v.c, v.s, v.g);
    barra.querySelectorAll("button,select,input").forEach(e => { e.disabled = true; });
    st.textContent = "salvo…";
    const scritti = [];
    const fatte = new Set();
    let da = 0;
    const passo = function () {
      if (da >= coppie.length) return Promise.resolve();
      const blocco = coppie.slice(da, da + MS_BLOCCO);
      st.textContent = "salvo… " + da + " su " + coppie.length;
      return fetch("/api/prezzi_base", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classi_man: blocco.map(c => ({ descrizione: c.descrizione, fornitore: c.fornitore,
          categoria: v.c, sottocategoria: v.s, gruppo: v.g, macro: v.macro })) }) })
        .then(function (r) {
          if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
          return r.json().then(function (j) { return { ok: r.ok && j && j.ok, j: j }; });
        }).then(function (e) {
          if (!e.ok) throw new Error((e.j && e.j.errore) || "salvataggio non riuscito");
          for (const s of e.j.scritto) scritti.push(s);
          for (const c of blocco) fatte.add(c.k);
          da += MS_BLOCCO;
          return passo();
        });
    };
    const esito = function (errore) {
      if (scritti.length) M.classiManualiScritte(scritti);
      /* un articolo e' spostato solo se lo sono tutte le sue coppie */
      const interi = new Set(scelti.filter(x => Object.entries(x.descForn || {}).every(([f, ds]) => ds.every(d => fatte.has(M.urChiave(d, f))))));
      const nOk = interi.size;
      for (const x of interi) MS_SEL.delete(chiave(x));
      _msMsg = errore
        ? "⚠ spostati " + nOk + " articoli su " + scelti.length + " in " + dove + ": " + errore + ". Gli altri restano selezionati."
        : "✓ " + (nOk === 1 ? "1 articolo spostato" : nOk + " articoli spostati") + " in " + dove;
      clearTimeout(_msTimer);
      _msTimer = setTimeout(function () { _msMsg = null; const b = document.querySelector("[data-ms]"); if (b && !MS_SEL.size) b.hidden = true; }, 9000);
      if (scritti.length) window.MEDUZA_RENDER_TIENI();
      else {
        barra.querySelectorAll("button,select,input").forEach(e => { e.disabled = false; });
        st.textContent = "⚠ non salvato: " + errore;
      }
    };
    passo().then(function () { return salvaEmojiNuove(v.emo); })
      .then(function () { esito(null); }, function (err) { esito(err && err.message ? err.message : "errore"); });
  };
  aggiorna();
  return function (host) {
    for (const c of host.querySelectorAll("input[data-sel-k]")) {
      c.checked = MS_SEL.has(c.dataset.selK);
      c.closest("tr").classList.toggle("ms-on", c.checked);
    }
    if (MS_SEL.size) aggiorna(host);
  };
}

/* ======================================== ZONA ASSEGNATA A MANO (D-090, D-102) */
/* Una tendina accanto al nome di ogni articolo di «Categoria non riconosciuta» (e di quelli gia'
   assegnati a mano, per cambiarli o toglierli): dall'08/10 non c'e' piu' la lista ripetuta sotto,
   «Assegna la zona a mano» (richiesta del cliente). Un articolo puo' raccogliere piu' descrizioni
   e fornitori: la scelta li assegna tutti insieme. Il salvataggio passa da /api/prezzi_base, che
   controlla permesso e zona; la memoria del browser segue `scritto`. Dopo il salvataggio la
   pagina si ridisegna (la riga cambia zona, i totali si spostano) e il ramo su cui si stava
   lavorando si riapre: assegnarne venti non deve voler dire riaprire l'albero venti volte. */
const ZONA_TOGLI = "__togli__";       // nessuna zona del config si chiama cosi'
function agganciaZone(card, coppie) {
  card.addEventListener("change", function (e) {
    const sel = e.target.closest && e.target.closest("select[data-zi]");
    if (!sel || !sel.value) return;
    const x = coppie[+sel.dataset.zi];
    const st = sel.parentElement.querySelector("[data-zi-st]");
    if (!x) return;
    if (!PUO_BASE) { if (st) st.textContent = "sola lettura per il tuo livello"; return; }
    const zona = sel.value === ZONA_TOGLI ? null : sel.value;
    sel.disabled = true;
    if (st) st.textContent = "salvo…";
    fetch("/api/prezzi_base", {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ zone: x.righe.map(c => ({ gruppo: x.gruppo, descrizione: c.descrizione, fornitore: c.fornitore, zona })) }),
    }).then(function (r) {
      if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
      return r.json().then(function (j) { return { ok: r.ok && j && j.ok, j: j }; });
    }).then(function (esito) {
      if (!esito.ok) throw new Error((esito.j && esito.j.errore) || "salvataggio non riuscito");
      M.zonaManualeScritta(esito.j.scritto);
      /* si riaprono la zona da cui si lavorava (se resta qualcosa da assegnare) e quella in
         cui la riga e' andata: si continua, e si vede dove e' finita */
      window._MEDUZA_RIAPRI = { cat: x.cat, sub: x.sub, grp: x.gruppo, zone: [x.zona, zona || x.torna || M.ZONA_ND] };
      window.MEDUZA_RENDER_TIENI();
    }).catch(function (err) {
      sel.disabled = false; sel.value = "";
      if (st) st.textContent = "non salvato: " + (err && err.message ? err.message : "errore");
    });
  });
}
/* ================================= SOTTOGRUPPI CREATI DAL CLIENTE (D-200, D-206) */
/* Un sottogruppo si crea dal PRODOTTO, non piu' dalla riga del gruppo nell'elenco (Walter, 29/10: «creare i sottogruppi dal
   prodotto stesso, togliere il pulsante dalla lista di tutti gli articoli»). Nella scheda di un articolo, accanto a «Sposta»,
   «📍 Sottogruppo» apre un pannello: scegli uno dei sottogruppi del gruppo (quelli del sistema e quelli creati) oppure ne scrivi
   uno nuovo, e il prodotto ci va; sotto, quelli creati nel gruppo si rinominano o si tolgono. Il salvataggio passa da
   /api/prezzi_base (`zone_voci` per la voce, `zone` per l'assegnazione): la voce nasce prima, poi il prodotto ci entra, e la
   memoria del browser segue cio' che il server dice di aver scritto. */
const sgOn = x => PUO_BASE && window.ZONE_VOCI_OK !== false && x.grp != null && x.cat !== "Non classificato";
const SG_NUOVA = "__nuovo__", SG_NESSUNO = "__nessuno__";
function sgBottone(x, aperto) {
  const g = x.grp, n = M.vociGruppo(g).length;
  return "<button type='button' class='sa-btn" + (aperto ? " on" : "") + "' data-sgp-apri title='Scegli o crea il sottogruppo di «" + escA(g)
    + "» a cui appartiene questo prodotto'>🔹 Sottogruppo" + (n ? " (" + n + ")" : "") + "</button><span class='p sm' data-sgp-msg></span>";
}
function sgPannello(aperto) {
  return "<div class='sa-sp' data-sgp" + (aperto ? "" : " hidden") + " style='margin:10px 0;padding:10px 12px;border:1px solid var(--acc);"
    + "border-radius:8px;background:var(--sa-k)'></div>";
}
/* il sottogruppo del prodotto adesso: quello a mano di una sua descrizione, se no la zona che vede l'albero */
function sgOra(x) {
  for (const [f, ds] of Object.entries(x.descForn || {})) for (const d of ds) { const z = M.zonaManuale(x.grp, d, f); if (z) return z; }
  return x.zona != null && M.zoneGruppo(x.grp).indexOf(x.zona) >= 0 ? x.zona : null;
}
function sgDisegna(box, x, st) {
  const g = x.grp, tutti = M.zoneGruppo(g), creati = M.vociGruppo(g), ora = sgOra(x);
  const opt = (v, t, sel) => "<option value='" + escA(v) + "'" + (sel ? " selected" : "") + ">" + esc(t) + "</option>";
  const nProd = z => (window.ZONE_MAN_DB || []).filter(e => e[0] === g && e[3] === z).length;
  const riga = z => "<li data-sg-voce='" + escA(z) + "' style='display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:3px 0'>"
    + "<span data-sg-nome>🔹 <b>" + esc(z) + "</b></span> <span class='p sm'>" + nProd(z) + " prodotti assegnati</span>"
    + "<button type='button' class='sa-btn' data-sg-rin title='Rinomina' style='padding:0 7px'>✏️</button>"
    + "<button type='button' class='sa-btn' data-sg-del title='Togli il sottogruppo' style='padding:0 7px'>✕</button></li>";
  box.innerHTML = "<div style='font-size:13.5px;margin-bottom:8px'><b>Sottogruppo di questo prodotto</b> · gruppo «" + esc(g) + "» · ora "
    + (ora ? "in <b>" + esc(ora) + "</b>" : "<span class='fl'>in nessun sottogruppo</span>") + "</div>"
    + "<div class='ed-r'><div class='ed-c'><div style='display:flex;flex-wrap:wrap;gap:8px;align-items:center'>"
    + "<select data-sgp-sel aria-label='Sottogruppo' style='" + _spSel + "'>"
    + opt(SG_NESSUNO, "— nessun sottogruppo —", !ora)
    + tutti.map(z => opt(z, "🔹 " + z, z === ora)).join("")
    + opt(SG_NUOVA, "➕ Nuovo sottogruppo…") + "</select>"
    + "<input type='text' data-sgp-nuovo maxlength='80' placeholder='nome del nuovo sottogruppo (es. Sgusciata 20/30)' hidden style='" + _spSel + ";min-width:240px'>"
    + "</div></div>"
    + "<div class='ed-az'><button type='button' class='sa-btn on' data-sgp-ok style='background:#238636;border-color:#238636;color:#fff'>Salva</button>"
    + "<button type='button' class='sa-btn' data-sgp-no>Annulla</button></div></div>"
    + "<div class='p sm' style='margin-top:6px' data-sgp-st>" + (st ? esc(st) : "") + "</div>"
    + "<div class='p sm' style='margin-top:6px'>Il prodotto entra nel sottogruppo scelto; vale anche per le fatture che arriveranno, per tutti i dispositivi. "
    + "Nell’elenco dei prodotti il gruppo si divide nei suoi sottogruppi; chi non è assegnato sta in «" + esc(M.SENZA_SOTT) + "».</div>"
    + (creati.length ? "<div style='margin-top:10px;font-size:13.5px'><b>Sottogruppi creati in «" + esc(g) + "»</b></div>"
      + "<ul style='list-style:none;margin:4px 0 0;padding:0'>" + creati.map(riga).join("") + "</ul>" : "");
}
function agganciaSottogruppo(K, x, aperta) {
  const box = K.inner.querySelector("[data-sgp]"), btn = K.inner.querySelector("[data-sgp-apri]");
  if (!box || !btn) return;
  const g = x.grp;
  const coppie = [];
  for (const [f, ds] of Object.entries(x.descForn || {})) for (const d of ds) coppie.push({ descrizione: d, fornitore: f });
  const post = corpo => fetch("/api/prezzi_base", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo) }).then(function (r) {
      if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
      return r.json().then(function (j) { return { ok: r.ok && j && j.ok, j: j }; });
    }).then(function (e) { if (!e.ok) throw new Error((e.j && e.j.errore) || "salvataggio non riuscito"); return e.j; });
  const occupato = v => box.querySelectorAll("button,select,input").forEach(e => { e.disabled = v; });
  /* dopo un salvataggio la pagina si ridisegna e la scheda si riapre con il pannello com'era (aperta.sg) e il messaggio accanto al tasto */
  const finito = (fatto, errore) => {
    occupato(false);
    if (errore) { const s = box.querySelector("[data-sgp-st]"); if (s) s.textContent = "⚠ non salvato: " + (errore.message || "errore"); return; }
    aperta.msg = fatto; aperta.msgSel = "[data-sgp-msg]"; aperta.sg = true;
    window.MEDUZA_RENDER_TIENI();
  };
  btn.onclick = function () {
    box.hidden = !box.hidden;
    aperta.sg = !box.hidden;
    btn.classList.toggle("on", aperta.sg);
    if (!box.hidden) { sgDisegna(box, x); const i = box.querySelector("[data-sgp-sel]"); if (i) i.focus(); }
  };
  if (!box.hidden) sgDisegna(box, x);
  box.addEventListener("change", function (e) {
    if (!e.target.matches || !e.target.matches("[data-sgp-sel]")) return;
    const n = box.querySelector("[data-sgp-nuovo]");
    n.hidden = e.target.value !== SG_NUOVA;
    if (!n.hidden) n.focus();
  });
  box.addEventListener("keydown", function (e) {
    if (e.key !== "Enter" || !e.target.closest) return;
    const i = e.target.closest("[data-sgp-nuovo],[data-sg-nuovo-nome]");
    if (!i) return;
    e.preventDefault();
    const b = i.hasAttribute("data-sgp-nuovo") ? box.querySelector("[data-sgp-ok]") : i.closest("li").querySelector("[data-sg-ok]");
    if (b) b.click();
  });
  box.addEventListener("click", function (e) {
    const t = e.target.closest && e.target.closest("[data-sgp-ok],[data-sgp-no],[data-sg-rin],[data-sg-del],[data-sg-ok],[data-sg-no]");
    if (!t) return;
    const st = box.querySelector("[data-sgp-st]");
    if (t.hasAttribute("data-sgp-no")) { box.hidden = true; aperta.sg = false; btn.classList.remove("on"); return; }
    if (t.hasAttribute("data-sgp-ok")) {
      if (!PUO_BASE) { st.textContent = "sola lettura per il tuo livello"; return; }
      const v = box.querySelector("[data-sgp-sel]").value;
      let zona = v === SG_NESSUNO ? null : v, nuova = null;
      if (v === SG_NUOVA) {
        nuova = box.querySelector("[data-sgp-nuovo]").value.trim();
        if (!nuova) { st.textContent = "⚠ scrivi il nome del sottogruppo"; return; }
        if (nuova.length > 80) { st.textContent = "⚠ al massimo 80 caratteri"; return; }
        zona = nuova;
      }
      if (zona === sgOra(x)) { st.textContent = "è già qui"; return; }
      if (!coppie.length) { st.textContent = "⚠ nessuna fattura di questo prodotto nel periodo"; return; }
      if (zona == null && !M.zoneGruppo(g).length) { st.textContent = "è già senza sottogruppo"; return; }
      occupato(true); st.textContent = "salvo…";
      const crea = nuova && M.zoneGruppo(g).indexOf(nuova) < 0
        ? post({ zone_voci: [{ gruppo: g, azione: "crea", zona: nuova }] }).then(j => { M.zoneVociScritte(j.scritto); }) : Promise.resolve();
      crea.then(() => post({ zone: coppie.map(c => ({ gruppo: g, descrizione: c.descrizione, fornitore: c.fornitore, zona })) }))
        .then(j => {
          M.zonaManualeScritta(j.scritto);
          finito(zona == null ? "✓ tolto dal sottogruppo" : "✓ in «" + zona + "»");
        }, e2 => { finito(null, e2); });
      return;
    }
    const li = t.closest("[data-sg-voce]");
    if (!li) return;
    const zona = li.dataset.sgVoce;
    const manda = voce => {
      occupato(true); st.textContent = "salvo…";
      post({ zone_voci: [Object.assign({ gruppo: g }, voce)] }).then(j => { M.zoneVociScritte(j.scritto); finito("✓ salvato"); }, e2 => finito(null, e2));
    };
    if (t.hasAttribute("data-sg-del")) {
      const n = (window.ZONE_MAN_DB || []).filter(e2 => e2[0] === g && e2[3] === zona).length;
      if (!window.confirm("Togliere il sottogruppo «" + zona + "»?" + (n ? "\n" + n + " prodotti assegnati tornano in «" + M.SENZA_SOTT + "»." : ""))) return;
      return manda({ azione: "togli", zona });
    }
    if (t.hasAttribute("data-sg-rin")) {
      li.querySelector("[data-sg-nome]").innerHTML = "<input type='text' data-sg-nuovo-nome maxlength='80' value='" + escA(zona) + "' style='" + _spSel + "'>"
        + " <button type='button' class='sa-btn on' data-sg-ok style='padding:0 8px'>Salva</button> <button type='button' class='sa-btn' data-sg-no style='padding:0 8px'>Annulla</button>";
      li.querySelector("[data-sg-nuovo-nome]").focus();
      return;
    }
    if (t.hasAttribute("data-sg-no")) { sgDisegna(box, x); return; }
    if (t.hasAttribute("data-sg-ok")) {
      const nuovo = li.querySelector("[data-sg-nuovo-nome]").value.trim();
      if (!nuovo || nuovo === zona) { sgDisegna(box, x); return; }
      if (M.zoneGruppo(g).indexOf(nuovo) >= 0) { st.textContent = "⚠ «" + nuovo + "» esiste già"; return; }
      return manda({ azione: "rinomina", zona, nuovo });
    }
  });
}
/* D-207 → D-215: nomi, emoji, creazione ed eliminazione di macro, categorie, sottocategorie e gruppi si fanno SOLO da Setup (views_setup.js).
   Qui l'albero si legge e basta: nessuna matita. `nm` traduce il nome di sistema nel nome mostrato. */
function riapriZona(card) {
  const R = window._MEDUZA_RIAPRI;
  if (!R) return;
  window._MEDUZA_RIAPRI = null;
  const g = [...card.querySelectorAll("details[data-grp]")].find(d =>
    d.dataset.grp === R.grp && d.dataset.grpSub === R.sub && d.dataset.grpCat === R.cat);
  if (!g) return;
  const zs = [...g.querySelectorAll(":scope > details[data-zona]")].filter(d => R.zone.indexOf(d.dataset.zona) >= 0);
  for (const z of zs.length ? zs : [g])
    for (let p = z; p; p = p.parentElement) {
      if (p.tagName === "DETAILS") p.open = true;
      if (p === card) break;
    }
}
/* ================================= UNITA' DI MISURA ASSEGNATA A MANO (D-093) */
/* Sottocategoria di lavoro dentro Non classificato: i prodotti food & beverage la cui fattura
   non dice l'unita' (UM vuota o «N/D»), su tutte le fatture. Non e' una categoria merceologica: le righe restano
   contate nella loro categoria, e qui la spesa si mostra ma non si somma (la macro e la
   categoria Non classificato tengono i loro totali). Una tendina per descrizione + fornitore,
   come le zone (D-090); il salvataggio passa da /api/prezzi_base.
   L'elenco si calcola e si disegna solo all'apertura (07/10): migliaia di righe con una tendina
   ciascuna, costruite a ogni ridisegno di Articoli, rallentavano tutta la pagina per una
   sottocategoria che resta quasi sempre chiusa. */
const SUB_UM = "Unità di misura mancante";
const UM_TOGLI = "__togli__";
const UM_ALTRA = "__altra__";
/* Le opzioni della tendina dell'unita' (Walter, 31/10): SOLO quelle standard del food cost (kg, lt, pz), piu' «Altra unità…» che apre un
   campo per scriverla a mano. Un'unita' gia' scelta in passato e non standard resta fra le opzioni, cosi' si vede e si puo' togliere. */
function umOpzioni(attuale) {
  const scelte = M.unitaScelte();
  const tutte = scelte.concat(attuale != null && scelte.indexOf(attuale) < 0 ? [attuale] : []);
  return (attuale == null ? "<option value=''>— scegli —</option>" : "")
    + tutte.map(u => "<option value='" + esc(u) + "'" + (u === attuale ? " selected" : "") + ">" + esc(u) + "</option>").join("")
    + "<option value='" + UM_ALTRA + "'>✍️ Altra unità…</option>"
    + (attuale == null ? "" : "<option value='" + UM_TOGLI + "'>Togli: torna senza unità</option>");
}
/* «Altra unità…»: accanto alla tendina compare un campo (1-6 lettere, maiuscole) con Salva; `vai(unita)` salva. */
function umAltra(sel, st, vai) {
  let box = sel.parentElement.querySelector("[data-um-altra]");
  if (box) { box.querySelector("input").focus(); return; }
  box = document.createElement("span");
  box.setAttribute("data-um-altra", "");
  box.innerHTML = " <input type='text' maxlength='6' placeholder='es. CT' aria-label='Scrivi l’unità' style='font:inherit;font-size:13.5px;width:70px;text-transform:uppercase'>"
    + " <button type='button' class='sa-btn on' data-um-altra-ok style='padding:0 8px'>Salva</button>"
    + " <button type='button' class='sa-btn' data-um-altra-no style='padding:0 8px'>Annulla</button>";
  sel.insertAdjacentElement("afterend", box);
  const inp = box.querySelector("input");
  const chiudi = () => { box.remove(); sel.value = ""; };
  const ok = () => {
    const v = inp.value.replace(/[\s.]/g, "").toUpperCase();
    if (!/^[A-Z]{1,6}$/.test(v) || v === "ND") { if (st) st.textContent = "scrivi da 1 a 6 lettere (es. CT)"; return; }
    if (st) st.textContent = "";
    vai(v);
  };
  box.querySelector("[data-um-altra-ok]").onclick = ok;
  box.querySelector("[data-um-altra-no]").onclick = chiudi;
  inp.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); ok(); } else if (e.key === "Escape") chiudi(); };
  inp.focus();
}
/* Il periodo della barra in parole: «trimestre», «7 giorni», o le due date dell'intervallo */
const perLab = () => M.getCustom() ? dIT(M.getCustom().from) + " → " + dIT(M.getCustom().to)
  : ((M.PERIODI.find(p => p.k === M.getPer()) || {}).lab || "periodo scelto").toLowerCase();
function agganciaUnita(card, coppie) {
  /* il prodotto apre la sua scheda (D-140): per nome dell'articolo, se no per descrizione */
  card.addEventListener("click", function (e) {
    const b = e.target.closest && e.target.closest("button[data-ui-apri]");
    const x = b && coppie[+b.dataset.uiApri];
    if (!x) return;
    if (!window.MEDUZA_APRI_ARTICOLO({ prodotto: x.prodotto, fornitore: x.fornitore }))
      window.MEDUZA_APRI_ARTICOLO({ prodotto: x.descrizione, fornitore: x.fornitore });
  });
  /* "toggle" non risale: si ascolta in cattura. Copre anche l'apertura dalla tendina delle categorie. */
  card.addEventListener("toggle", function (e) {
    const d = e.target;
    if (d && d.open && d.matches && d.matches("details[data-sub-um]")) caricaUnita(card, coppie);
    ricordaModificati(d);
  }, true);
  card.addEventListener("change", function (e) {
    const sel = e.target.closest && e.target.closest("select[data-ui]");
    if (!sel || !sel.value) return;
    const x = coppie[+sel.dataset.ui];
    const st = sel.parentElement.querySelector("[data-ui-st]");
    if (!x) return;
    salvaUnitaMan(x, sel, st, function () { window._MEDUZA_RIAPRI_UM = true; window.MEDUZA_RENDER_TIENI(); });
  });
}
/* Una tendina dell'unita' (nell'elenco di Non classificato o nella scheda dell'articolo, D-180): salva, aggiorna la memoria
   e chiama `dopo` (che ridisegna). */
function salvaUnitaMan(x, sel, st, dopo, scritta) {
  if (!PUO_BASE) { if (st) st.textContent = "sola lettura per il tuo livello"; return; }
  if (scritta === undefined && sel.value === UM_ALTRA) return umAltra(sel, st, v => salvaUnitaMan(x, sel, st, dopo, v));
  const unita = scritta !== undefined ? scritta : sel.value === UM_TOGLI ? null : sel.value;
  sel.disabled = true;
  if (st) st.textContent = "salvo…";
  fetch("/api/prezzi_base", {
    method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ unita_man: [{ descrizione: x.descrizione, fornitore: x.fornitore, unita }] }),
  }).then(function (r) {
    if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
    return r.json().then(function (j) { return { ok: r.ok && j && j.ok, j: j }; });
  }).then(function (esito) {
    if (!esito.ok) throw new Error((esito.j && esito.j.errore) || "salvataggio non riuscito");
    M.unitaManualeScritta(esito.j.scritto);
    dopo();
  }).catch(function (err) {
    sel.disabled = false; sel.value = "";
    if (st) st.textContent = "non salvato: " + (err && err.message ? err.message : "errore");
  });
}
/* Dopo il salvataggio si riapre l'elenco: sceglierne venti non vuol dire riaprire l'albero venti volte. */
function riapriUnita(card, coppie) {
  if (!window._MEDUZA_RIAPRI_UM) return;
  window._MEDUZA_RIAPRI_UM = false;
  const d = card.querySelector("details[data-sub-um]");
  for (let p = d; p && p !== card; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true;
  caricaUnita(card, coppie);
}
/* Solo il titolo: conteggi, spesa e tabelle arrivano con `caricaUnita`, alla prima apertura. */
function blocUnita(c) {
  if (!c) return "";
  return "<details class='lv lv-s' data-sub='" + esc(SUB_UM) + "' data-sub-cat='Non classificato' data-sub-um>"
    + "<summary class='mt mt-s' style='font-size:14.5px'>"
    + "<span>📏 " + esc(SUB_UM) + "<span class='hint' data-um-conto style='margin:0 0 0 8px;display:inline'>"
    + "food &amp; beverage, si carica all'apertura</span></span>"
    + "<span class='hint' data-um-spesa style='display:inline;margin:0'></span></summary>"
    + "<div data-um-corpo></div></details>";
}
/* Calcola l'elenco e lo disegna nel corpo, una volta per disegno della vista: dopo un
   salvataggio la vista si rifa' da capo e il corpo torna vuoto. */
function caricaUnita(card, coppie) {
  const d = card.querySelector("details[data-sub-um]");
  const corpo = d && d.querySelector("[data-um-corpo]");
  if (!corpo || corpo.dataset.fatto) return;
  corpo.dataset.fatto = "1";
  coppie.length = 0;
  /* il periodo della barra (D-140): cambiarlo aggiorna l'elenco e lo lascia aperto (D-138) */
  const lista = M.senzaUnita(M.range(0), true);
  const daFare = lista.filter(x => x.unita == null), fatte = lista.filter(x => x.unita != null);
  const riga = x => {
    const i = coppie.length;
    coppie.push({ descrizione: x.descrizione, fornitore: x.fornitore, prodotto: x.prodotto });
    const opz = umOpzioni(x.unita);
    /* la descrizione apre la scheda dell'articolo (D-140), come in «Peso da scegliere» */
    return { c: ["<button type='button' class='sa-link' data-ui-apri='" + i + "' title='Apri la scheda dell’articolo'>"
      + esc(x.descrizione) + " ↗</button>", esc(x.fornitore || "n/d"),
      "<span class='p sm'>" + esc((M.emoCat(x.categoria) ? M.emoCat(x.categoria) + " " : "") + x.categoria
        + (x.sottocategoria ? " › " + x.sottocategoria : "")) + "</span>",
      num(x.n) + " rig" + (x.n === 1 ? "a" : "he") + " · qtà " + M.nfmt(x.qty, 0, 2)
        + " · " + eur(x.tot) + "<div class='p sm'>ultima " + esc(dIT(x.ultima)) + "</div>",
      "<select data-ui='" + i + "'" + (PUO_BASE ? "" : " disabled title='Sola lettura per il tuo livello'")
        + " style='font:inherit;font-size:13.5px'>" + opz + "</select>"
        + " <span class='p sm' data-ui-st></span>"] };
  };
  const testa = ["Descrizione in fattura", "Fornitore", "Categoria", "Righe · quantità · spesa", "Unità"];
  d.querySelector("[data-um-conto]").textContent = "food & beverage, " + perLab() + ": " + num(daFare.length) + " da scegliere"
    + (fatte.length ? ", " + num(fatte.length) + " assegnate a mano" : "");
  d.querySelector("[data-um-spesa]").textContent = eur(lista.reduce((t, x) => t + x.tot, 0))
    + " già contati nelle loro categorie";
  corpo.innerHTML = "<div class='hint' style='margin:10px 0 4px'>Prodotti food &amp; beverage la cui fattura non dice "
    + "l'unità di misura (vuota o «N/D»), nel periodo scelto (" + esc(perLab()) + ", si cambia dalla barra in alto). Scegli in che cosa è contata la quantità: la scelta "
    + "vale anche per le prossime fatture con la stessa descrizione dello stesso fornitore, e i prezzi di quelle "
    + "righe diventano €/unità scelta. Le righe che un'unità ce l'hanno non si toccano.</div>"
    + (daFare.length ? tbl(testa, daFare.map(riga)) : "<div class='hint'>Nessuna da scegliere.</div>")
    + modificati("um", fatte.length, "Assegnate a mano: si possono cambiare o togliere", tbl(testa, fatte.map(riga)));
}
/* «✋ Modificati a mano» (richiesta del cliente 26/10): le voci gia' scelte escono dall'elenco di lavoro e stanno in una sezione chiusa,
   che si apre solo al clic. Una volta salvata da qui, la voce sparisce dall'elenco e compare li'. Resta aperta se la si era aperta
   (salvare ridisegna la pagina), e la memoria e' per sezione. */
const MODOPEN = () => (window._MEDUZA_MODOPEN = window._MEDUZA_MODOPEN || {});
function modificati(chiave, n, nota, corpo) {
  if (!n) return "";
  return "<details class='dt' data-mod='" + chiave + "'" + (MODOPEN()[chiave] ? " open" : "") + " style='margin-top:12px'>"
    + "<summary>✋ Modificati a mano · " + num(n) + "</summary><div class='dtb'><div class='hint' style='margin:0 0 6px'>" + esc(nota)
    + "</div>" + corpo + "</div></details>";
}
function ricordaModificati(d) {
  if (d && d.matches && d.matches("details[data-mod]")) MODOPEN()[d.dataset.mod] = d.open;
}

/* ============================ IL CIBO IN KG: COME SI CONTA, E LA SCELTA A MANO (D-114, D-136) */
/* Per ogni descrizione + fornitore + unita' della fattura di un cibo contato a pezzi (cartoni, buste…):
   come si conta e perche', e i tasti per cambiarlo. KG col peso letto nella descrizione (o con quello scelto
   fra i pesi letti, quando ce n'e' piu' d'uno), oppure come in fattura. D-136: anche in un'altra unita'
   letta nella descrizione (PZ, LT, CF…: «UOVA 30PZ» = 30 PZ per NR, e i prezzi diventano €/PZ), e quanti kg
   (o pezzi, litri) sono in un'unita' si possono scrivere a mano: senza peso nella descrizione il KG non e'
   piu' bloccato, ma la riga dice che il peso non e' scritto. Lo stesso pezzo sta nella scheda dell'articolo
   e in Non classificato › «Peso da scegliere»; il salvataggio passa da /api/prezzi_base come zone e unita'
   (D-090, D-093), e la memoria segue `scritto`. */
const PK_MOTIVO = {
  nessuno: "nella descrizione non c'è il peso",
  intervallo: "nella descrizione il peso è un intervallo, non quanto pesa un'unità",
  volume: "nella descrizione c'è un volume, non un peso",
  interno: "il peso nella descrizione è di una confezione più piccola, e quante ce ne sono la fattura non lo dice",
};
const pkAuto = c => (!c.noAuto && c.p.stato === "certo" ? c.p.kg : "fattura");
const pkUguale = (a, b) => a === b || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 1e-9);
const pkPuo = () => PUO_BASE && window.PESO_MAN_OK !== false;
/* il valore di un tasto: «fattura», «PZ:30» o un numero di kg */
const pkLeggi = t => (t === "fattura" || t.indexOf(":") > 0 ? t : Number(t));
/* Una voce: descrizione, i tasti, perche' e' contata cosi', il campo «a mano» e l'avviso. `i` e' l'indice
   della voce in `coppie` (le descrizioni con apostrofi non passano da un attributo); `extra` sono altri
   pezzi (gia' in HTML) accanto al fornitore; `apri`: la descrizione apre la scheda dell'articolo (D-137).
   Niente puntino centrale come separatore (D-137): i pezzi stanno in fila, staccati dal margine. */
function pkRiga(c, i, extra, apri) {
  const auto = pkAuto(c), ora = c.man !== undefined ? c.man : auto, u = c.unita;
  const lab = v => { const k = M.pkConv(v); return M.convTxt(k.f, k.a) + " per " + u; };
  const opz = [];
  if (c.p.stato === "certo" && !c.fisso) opz.push({ v: c.p.kg });
  opz.push({ v: "fattura", lab: "Come in fattura (" + u + ")" });
  if (c.p.stato === "ambiguo") c.p.cand.forEach(k => opz.push({ v: k.kg, t: k.testo }));
  /* i pezzi e i litri letti nella descrizione (D-136) */
  M.contiPer(c.descrizione, u).forEach(k => opz.push({ v: M.pkVal(k.a, k.f), t: k.testo }));
  /* una scelta a mano che la descrizione oggi non dice piu' cosi' (o scritta a mano): resta, ed e' accesa */
  if (c.man !== undefined && c.man !== "fattura" && !opz.some(o => pkUguale(o.v, c.man))) opz.push({ v: c.man });
  const puo = pkPuo();
  const btn = o => "<button type='button' data-pk='" + i + "' data-pk-v='" + escA(String(o.v)) + "'"
    + (pkUguale(o.v, ora) ? " class='on' aria-pressed='true'" : " aria-pressed='false'") + (puo ? "" : " disabled")
    + (o.t ? " title='" + escA("letto nella descrizione: «" + o.t + "»") + "'" : "") + ">" + esc(o.lab || lab(o.v)) + "</button>";
  const mc = c.man !== undefined && c.man !== "fattura" ? M.pkConv(c.man) : null;
  const st = c.man === "fattura" ? "✋ Scelto a mano: contato in " + u + ", come in fattura."
    : mc ? "✋ Scelto a mano: " + M.convTxt(mc.f, mc.a) + " per " + u + (mc.a === "KG" ? "" : ", prezzi in €/" + mc.a) + "."
    : c.noAuto ? "Resta in " + u + ", come in fattura. Per contarlo in un altro modo scegli un tasto qui sopra o scrivi qui sotto quanti kg, "
      + "pezzi o litri ci sono in un " + u + "."
    : c.p.stato === "certo" ? (c.p.unita ? "In fattura è già un peso (" + u + "): contato in KG."
      : "Contato in KG: «" + c.p.testo + "» nella descrizione, cioè " + M.kgTxt(c.p.kg) + " per " + u + ".")
    : c.p.stato === "ambiguo" ? "⚠️ " + (c.p.cand.length > 1
        ? "Nella descrizione ci sono più pesi possibili (" + c.p.cand.map(k => "«" + k.testo + "»").join(", ") + ")"
        : "Non è sicuro che «" + c.p.cand[0].testo + "» sia il peso di un " + u + " della fattura")
      + ": resta in " + u + " finché non scegli quanto pesa un " + u + "."
    : "Resta in " + u + ", come in fattura: " + PK_MOTIVO[c.p.motivo] + (c.p.testo ? " («" + c.p.testo + "»)" : "")
      + ". Se sai quanto pesa un " + u + ", scrivilo qui sotto.";
  /* A mano (D-136): quanti kg, o quante unita' fra quelle lette, per unita' della fattura */
  const unita = ["KG"];
  for (const o of opz) { const k = o.v === "fattura" ? null : M.pkConv(o.v); if (k && unita.indexOf(k.a) < 0) unita.push(k.a); }
  for (const x of [M.UNITA_PZ, "LT"]) if (unita.indexOf(x) < 0) unita.push(x);
  /* contare in KG un prodotto gia' in KG (o in LT in LT) non ha senso: l'unita' della fattura non e' una destinazione */
  if (c.fisso) unita.splice(0, unita.length, ...unita.filter(x => x !== c.unita));
  const dis = puo ? "" : " disabled";
  const man = "<div class='pk-man'><span class='p sm'>✍️ A mano:</span> "
    + "<input type='text' inputmode='decimal' data-pk-n='" + i + "' placeholder='quanti'" + dis
    + " value='" + (mc ? escA(String(mc.f).replace(".", ",")) : "") + "' aria-label='" + escA("Quanti per " + u) + "'> "
    + "<select data-pk-a='" + i + "'" + dis + " aria-label='In che unità'>"
    + unita.map(x => "<option" + ((mc ? mc.a : "KG") === x ? " selected" : "") + ">" + esc(x) + "</option>").join("")
    + "</select> <span class='p sm'>per " + esc(u) + "</span> "
    + "<button type='button' class='btn' data-pk-man='" + i + "'" + dis + ">Salva</button>"
    + (c.p.stato === "assente" && !c.noAuto ? "<div class='p sm'>⚠️ " + esc(PK_MOTIVO[c.p.motivo])
      + ": quello che scrivi vale per tutte le fatture di questo prodotto da questo fornitore.</div>" : "")
    + "</div>";
  return "<div class='pk-r' data-pk-riga='" + i + "'>"
    + "<div class='pk-d'>" + (apri ? "<button type='button' class='sa-link pk-apri' data-pk-apri='" + i + "' title='Apri la scheda dell’articolo'><b>"
      + esc(c.descrizione) + "</b> ↗</button>" : "<b>" + esc(c.descrizione) + "</b>")
    /* D-139: accanto all'unita' della fattura, quella in cui si misura adesso («in fattura PZ», «misurato in UNITÀ») */
    + [esc(c.fornitore || "n/d"), "in fattura " + esc(u), "misurato in " + esc(ora === "fattura" ? u : M.pkConv(ora).a)]
      .concat(extra || []).map(x => "<span class='p sm pk-m'>" + x + "</span>").join("")
    + "</div>"
    + "<div class='seg pk-seg' role='group' aria-label='Come si conta'>" + opz.map(btn).join("") + "</div>"
    + " <span class='p sm' data-pk-st></span>"
    + "<div class='p sm pk-st'>" + esc(st) + "</div>" + man
    + "<div class='pk-avv' data-pk-avv role='alert' hidden></div></div>";
}
/* I clic dentro `root`: un tasto o «Salva» salvano, poi `dopo(c)` ridisegna. Tornare alla scelta che
   l'automatico fa da solo toglie quella a mano (kg null). */
function agganciaPeso(root, coppie, dopo) {
  const salva = function (c, riga, v) {
    const st = riga.querySelector("[data-pk-st]");
    if (!PUO_BASE) { if (st) st.textContent = "sola lettura per il tuo livello"; return; }
    const kg = pkUguale(v, pkAuto(c)) ? null : v, k = kg === null || kg === "fattura" ? null : M.pkConv(kg);
    const voce = { descrizione: c.descrizione, fornitore: c.fornitore, unita: c.unita, kg: k ? k.f : kg };
    if (k && k.a !== "KG") voce.a = k.a;
    const tasti = [...riga.querySelectorAll("button[data-pk], button[data-pk-man], input[data-pk-n], select[data-pk-a]")];
    tasti.forEach(x => { x.disabled = true; });
    if (st) st.textContent = "salvo…";
    fetch("/api/prezzi_base", {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ peso_man: [voce] }),
    }).then(function (r) {
      if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
      return r.json().then(function (j) { return { ok: r.ok && j && j.ok, j: j }; });
    }).then(function (esito) {
      if (!esito.ok) throw new Error((esito.j && esito.j.errore) || "salvataggio non riuscito");
      M.pesoManualeScritto(esito.j.scritto);
      dopo(c);
    }).catch(function (err) {
      tasti.forEach(x => { x.disabled = false; });
      if (st) st.textContent = "non salvato: " + (err && err.message ? err.message : "errore");
    });
  };
  /* «Salva»: il numero scritto, nell'unita' scelta. Un numero che non sta in piedi si dice e non parte. */
  const aMano = function (c, riga) {
    const avv = riga.querySelector("[data-pk-avv]");
    const t = (riga.querySelector("input[data-pk-n]").value || "").replace(/\s/g, "").replace(",", ".");
    const a = riga.querySelector("select[data-pk-a]").value, f = /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
    const no = m => { avv.hidden = false; avv.textContent = "⚠️ " + m; };
    if (!(f > 0)) return no("Scrivi quanti " + (a === "KG" ? "kg" : a) + " ci sono in un " + c.unita + ": un numero sopra zero, come 2,5.");
    if (f > (a === "KG" ? 1000 : 100000)) return no("Troppi: " + t.replace(".", ",") + " " + a + " per " + c.unita + " non è un'unità di una fattura.");
    if (c.fisso && a === c.unita) return no("Il prodotto è già in " + c.unita + ": scegli un’altra unità in cui contarlo.");
    if (f === 1 && (a === c.unita || (a === M.UNITA_PZ && M.famUm(c.unita) === "PZ"))) return no("1 " + a + " per " + a + " è come in fattura: usa il tasto «Come in fattura (" + c.unita + ")».");
    avv.hidden = true;
    const v = M.pkVal(a, f);
    if (pkUguale(v, c.man !== undefined ? c.man : pkAuto(c))) return;
    salva(c, riga, v);
  };
  root.addEventListener("click", function (e) {
    const b = e.target.closest && e.target.closest("button[data-pk], button[data-pk-man]");
    if (!b || !root.contains(b) || b.disabled) return;
    const c = coppie[+(b.dataset.pk || b.dataset.pkMan)], riga = b.closest("[data-pk-riga]");
    if (!c || !riga) return;
    if (b.hasAttribute("data-pk-man")) return aMano(c, riga);
    if (b.classList.contains("on")) return;
    salva(c, riga, pkLeggi(b.dataset.pkV));
  });
  root.addEventListener("keydown", function (e) {
    const inp = e.target.closest && e.target.closest("input[data-pk-n]");
    if (!inp || e.key !== "Enter") return;
    e.preventDefault();
    const b = inp.parentNode.querySelector("button[data-pk-man]");
    if (b) b.click();
  });
}
/* Le voci di un articolo aperto: le sue righe del periodo (quelle dei prezzi), per descrizione + fornitore +
   unita' della fattura. Solo cibo, e solo cio' che si puo' contare in KG o restare com'e' (non KG, non LT). */
function coppiePeso(x) {
  const m = new Map();
  for (const b of x.prezzi || []) for (const r of b.righe || []) {
    const um = M.umNorm(r.umConv !== undefined ? r.umConv : r.unita);
    if (um === M.UM_ND) continue;
    /* D-182: KG e LT compresi. Una riga gia' in KG o in LT non ha niente da dedurre dalla descrizione: resta com'e' finche'
       la persona non sceglie un'altra unita'. Fuori dal cibo, idem (D-181). */
    const fisso = um === "KG" || um === "LT", noAuto = M.famMacro(x.macro) !== "FOOD" || fisso;
    const desc = r.descrizione || r.prodotto, p = fisso ? { stato: "assente", motivo: "nessuno" } : M.pesoPer(desc, um);
    if ((p.stato === "volume" && !noAuto) || p.stato === "nd") continue;
    const k = M.urChiave(desc, r.fornitore) + "|" + um;
    if (!m.has(k)) m.set(k, { descrizione: desc, fornitore: r.fornitore || "", unita: um, p, noAuto, fisso,
      man: M.pesoManuale(desc, r.fornitore, um) });
  }
  return [...m.values()];
}
/* 📏 L'unita' di misura nella scheda dell'articolo (D-180, richiesta del cliente 26/10): «possibilita' di cambiare unita' gia' nella
   scheda del prodotto, non per forza da Non classificato». Le voci (descrizione + fornitore) dell'articolo la cui fattura non dice
   l'unita' (vuota o «N/D»), food & beverage: la stessa scelta, la stessa memoria e lo stesso salvataggio dell'elenco di Non classificato.
   Un'unita' scritta in fattura non si riscrive (D-064): se il cibo e' contato a pezzi, il peso sta nel riquadro «Unita' di misura» sotto. */
function umBlocco(x, coppie) {
  const lista = M.senzaUnitaDi ? M.senzaUnitaDi(x.rr || [], true) : [];
  if (!lista.length) return "";
  return "<div class='pk' data-um-box><div class='pk-h'>📏 UNITÀ DI MISURA MANCANTE</div>"
    + "<div class='p sm'>In fattura " + (lista.length === 1 ? "questa voce non dice" : "queste voci non dicono") + " in che cosa è contata la quantità: scegli l’unità. "
    + "La scelta vale anche per le prossime fatture con la stessa descrizione dello stesso fornitore, e i prezzi diventano €/unità scelta.</div>"
    + lista.map(function (c) {
      const i = coppie.length;
      coppie.push({ descrizione: c.descrizione, fornitore: c.fornitore });
      const opz = umOpzioni(c.unita);
      return "<div class='pk-r'><div class='pk-d'><b>" + esc(c.descrizione) + "</b>"
        + [esc(c.fornitore || "n/d"), num(c.n) + (c.n === 1 ? " riga" : " righe") + " · " + eur(c.tot)]
          .map(t => "<span class='p sm pk-m'>" + t + "</span>").join("") + "</div>"
        + "<select data-umx='" + i + "'" + (PUO_BASE ? "" : " disabled title='Sola lettura per il tuo livello'")
        + " style='font:inherit;font-size:13.5px'>" + opz + "</select> <span class='p sm' data-umx-st></span>"
        + (c.unita != null ? "<div class='p sm pk-st'>✋ Scelta a mano: si può cambiare o togliere.</div>" : "") + "</div>";
    }).join("") + "</div>";
}
/* ⚖️ «Scegli unità e quantità» (D-181, richiesta del cliente 26/10): per OGNI prodotto, non solo per quelli in Non classificato, un
   pulsante accanto ad «Alert prezzi», «+ Preventivo» e «Sposta» apre il pannello con l'unita' mancante e il peso/conteggio. Resta
   aperto dopo un salvataggio (la scheda si ridisegna). Se non c'e' niente da scegliere (tutto gia' in KG o in LT) lo dice. */
function uqBottone(aperto) {
  return "<button type='button' class='sa-btn" + (aperto ? " on" : "") + "' data-uq-apri title='Scegli l’unità di misura e la quantità: "
    + "in che cosa è contato questo prodotto (KG, pezzi, litri) e quanti ce ne sono in un’unità di fattura'>⚖️ Scegli unità e quantità</button>";
}
function uqPannello(x, umc, pk, aperto) {
  const um = umBlocco(x, umc), pb = pkBlocco(pk);
  return "<div class='uq' data-uq" + (aperto ? "" : " hidden") + "><div class='uq-h'>⚖️ Unità e quantità</div>"
    + (um || pb ? um + pb : "<div class='p sm'>Nel periodo scelto questo prodotto non ha righe con un prezzo e un’unità: allarga il periodo dalla barra in alto per scegliere unità e quantità.</div>")
    + "</div>";
}
function pkBlocco(coppie) {
  if (!coppie.length) return "";
  return "<div class='pk' data-pk-box><div class='pk-h'>⚖️ UNITÀ DI MISURA</div>"
    + (coppie.every(c => c.noAuto)
      ? "<div class='p sm'>Questo prodotto resta come in fattura finché non scegli tu in che unità e quanta quantità contarlo: in KG, in pezzi o in litri, "
        + "col peso letto nella descrizione o scritto a mano (anche se oggi è già in KG o in litri). La scelta cambia i prezzi (€/unità) di tutte le sue fatture.</div>"
      : "<div class='p sm'>Il cibo si conta in KG, col peso scritto nella descrizione; oppure in pezzi o litri, o col peso scritto a mano.</div>")
    + (window.PESO_MAN_OK === false ? "<div class='p sm'>La scelta a mano si attiva quando il database avrà la "
      + "tabella nuova (aggiornamento dal Pi).</div>" : "")
    + coppie.map((c, i) => pkRiga(c, i)).join("") + "</div>";
}
/* «⚖️ Peso da scegliere», sottocategoria di lavoro in Non classificato come «Unità di misura mancante»: i
   cibi la cui descrizione dice piu' pesi possibili, e quelli scelti a mano. Si calcola e si disegna solo
   all'apertura (D-094). */
const SUB_PK = "Peso da scegliere";
function blocPeso(c) {
  if (!c) return "";
  return "<details class='lv lv-s' data-sub='" + esc(SUB_PK) + "' data-sub-cat='Non classificato' data-sub-pk>"
    + "<summary class='mt mt-s' style='font-size:14.5px'>"
    + "<span>⚖️ " + esc(SUB_PK) + "<span class='hint' data-pk-conto style='margin:0 0 0 8px;display:inline'>"
    + "food, si carica all'apertura</span></span>"
    + "<span class='hint' data-pk-spesa style='display:inline;margin:0'></span></summary>"
    + "<div data-pk-corpo></div></details>";
}
function caricaPeso(card, coppie) {
  const d = card.querySelector("details[data-sub-pk]");
  const corpo = d && d.querySelector("[data-pk-corpo]");
  if (!corpo || corpo.dataset.fatto) return;
  corpo.dataset.fatto = "1";
  coppie.length = 0;
  /* il periodo della barra in alto (D-137), come il resto di Articoli: cambiarlo rifa' la pagina */
  const w = M.range(0);
  const lista = M.pesoDaScegliere(w, true);
  lista.forEach(x => coppie.push(x));
  const daFare = lista.filter(x => x.man === undefined), fatte = lista.filter(x => x.man !== undefined);
  /* la data dell'ultimo acquisto (D-137), le righe e la spesa (D-139) non ci sono: si leggono aprendo la scheda */
  const voce = x => pkRiga(x, coppie.indexOf(x), [esc((M.emoCat(x.categoria) ? M.emoCat(x.categoria) + " " : "")
    + (x.categoria || "") + (x.sottocategoria ? " › " + x.sottocategoria : ""))], true);
  const per = perLab();
  d.querySelector("[data-pk-conto]").textContent = "food, " + per + ": " + num(daFare.length) + " da scegliere"
    + (fatte.length ? ", " + num(fatte.length) + " scelti a mano" : "");
  d.querySelector("[data-pk-spesa]").textContent = eur(lista.reduce((t, x) => t + x.tot, 0)) + " già contati nelle loro categorie";
  corpo.innerHTML = "<div class='hint' style='margin:10px 0 4px'>Il cibo si conta in KG col peso scritto nella descrizione. "
    + "Nel periodo scelto (" + esc(per) + ", si cambia dalla barra in alto): " + num(lista.conti.auto) + " prodotti contati a pezzi sono passati in KG da soli, "
    + num(lista.conti.assenti) + " restano come in fattura perché il peso non c'è. Qui quelli con più pesi possibili: "
    + "scegli quanto pesa un'unità della fattura, contali in pezzi (o nell'unità letta nella descrizione: i prezzi diventano "
    + "€/PZ), scrivi tu quanti kg sono, o lasciali come in fattura. La scelta vale anche per le prossime "
    + "fatture con la stessa descrizione dello stesso fornitore.</div>"
    + (window.PESO_MAN_OK === false ? "<div class='hint'>La scelta a mano si attiva quando il database avrà la tabella "
      + "nuova (aggiornamento dal Pi).</div>" : "")
    + (daFare.length ? daFare.map(voce).join("") : "<div class='hint'>Nessuno da scegliere.</div>")
    + modificati("pk", fatte.length, "Scelti a mano: si possono cambiare", fatte.map(voce).join(""));
}
function agganciaPesoLista(card, coppie) {
  const d = card.querySelector("details[data-sub-pk]");
  if (!d) return;
  d.addEventListener("toggle", function () { if (d.open) caricaPeso(card, coppie); });
  d.addEventListener("toggle", function (e) { ricordaModificati(e.target); }, true);
  agganciaPeso(d, coppie, function () { window._MEDUZA_RIAPRI_PK = true; window.MEDUZA_RENDER_TIENI(); });
  /* il prodotto apre la sua scheda (D-137): per nome dell'articolo, se no per descrizione */
  d.addEventListener("click", function (e) {
    const b = e.target.closest && e.target.closest("button[data-pk-apri]");
    const c = b && coppie[+b.dataset.pkApri];
    if (!c) return;
    if (!window.MEDUZA_APRI_ARTICOLO({ prodotto: c.prodotto, fornitore: c.fornitore }))
      window.MEDUZA_APRI_ARTICOLO({ prodotto: c.descrizione, fornitore: c.fornitore });
  });
}
/* Dopo il salvataggio l'elenco si riapre: sceglierne venti non vuol dire riaprire l'albero venti volte. */
function riapriPeso(card, coppie) {
  if (!window._MEDUZA_RIAPRI_PK) return;
  window._MEDUZA_RIAPRI_PK = false;
  const d = card.querySelector("details[data-sub-pk]");
  for (let p = d; p && p !== card; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true;
  if (d) caricaPeso(card, coppie);
}

/* ============================================ MERCEOLOGIA (4 livelli + macro) */
/* Gerarchia MACRO › categoria › sottocategoria › gruppo › referenza sugli ACQUISTI.
   Prima esisteva un solo livello piatto e la categoria era quella del fornitore:
   l'Olio EVO comprato dall'ortofrutticolo veniva contato come Ortofrutta e ne
   gonfiava il costo. Qui la categoria e' quella del PRODOTTO.

   La MACRO non e' una classificazione nuova: e' un raggruppamento delle categorie,
   e ogni categoria sta in UNA sola macro ⇒ la somma delle macro e' la spesa totale.
   Serve a due cose concrete: leggere "quanto spendo di cibo" senza sommare 9 voci a
   mente, e tenere tutto cio' che non e' cibo o bevanda (attrezzature, materiali, marketing,
   utenze, servizi, partite finanziarie) FUORI dal
   food cost — e' l'errore che farebbe sembrare un costo di gestione un acquisto di
   magazzino.

   Il GRUPPO e' il quarto livello dentro la sottocategoria (Pesce › Molluschi
   cefalopodi › Polpo) e arriva calcolato dal server sulla riga. Dove la
   sottocategoria non ha dettaglio si salta il livello: uno strato con una sola voce
   "—" e' rumore che assomiglia a un dato mancante.

   Le EMOJI vengono dal dizionario in `config/merceologia.json` (D-033), non da un
   `switch` qui: se vivessero nella vista, una categoria nuova nascerebbe senza icona
   e nessun test lo direbbe. Qui si chiedono per nome e basta. */
/* D-156, TESSERE DELLE CATEGORIE (richiesta del cliente 20/10): ogni categoria e' un riquadro grande con le sue cifre
   e un grafico dell'andamento della spesa nel periodo scelto. La serie e' una sola passata sulle righe del periodo:
   il periodo si taglia in al piu' 14 intervalli di ampiezza "tonda" (1, 2, 3, 7, 14, 30, 60, 91, 182, 365… giorni),
   cosi' 7 giorni sono 7 punti, 3 mesi sono 13 settimane e 12 mesi sono 13 mesi, e ogni punto ha la sua data. */
function serieCategorie(r) {
  if (!r || r.gg < 2) return null;
  const T = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const t0 = T(r.from), gg = Math.round((T(r.to) - t0) / 864e5) + 1;
  let step = 1;
  for (const c of [1, 2, 3, 7, 14, 30, 60, 91, 182, 365, 730, 1460, 3650]) { step = c; if (Math.ceil(gg / c) <= 14) break; }
  const n = Math.ceil(gg / step);
  if (n < 2) return null;
  const iso = ms => new Date(ms).toISOString().slice(0, 10);
  const intervalli = [];
  for (let i = 0; i < n; i++) intervalli.push({ da: iso(t0 + i * step * 864e5), a: iso(Math.min(t0 + ((i + 1) * step - 1) * 864e5, T(r.to))) });
  const perCat = new Map(), giorno = new Map();
  for (const x of M.righeIn(r)) {
    let b = giorno.get(x.data);
    if (b === undefined) giorno.set(x.data, b = Math.min(n - 1, Math.max(0, Math.floor((T(x.data) - t0) / 864e5 / step))));
    const ck = x.categoria || "Non classificato";
    let v = perCat.get(ck);
    if (!v) perCat.set(ck, v = new Array(n).fill(0));
    v[b] += x.totale;
  }
  return { n, intervalli, perCat };
}
/* Il grafico di una tessera: una linea sola con la sua area, 2 px, il punto dell'ultimo intervallo e, al passaggio
   (D-261: senza interazione) niente guida ne' valore. Niente asse: la tessera dice gia' il totale,
   il grafico dice FORMA e momento (primo e ultimo giorno sotto). Senza il permesso dei totali non si disegna (D-129). */
function sparkCategoria(sp, k, piccolo) {
  return sparkVettore(sp, sp && sp.perCat.get(k), k, piccolo);
}
/* la stessa serie per una macro: la somma delle sue categorie (le macro sommano le categorie, D-156) */
function sparkMacro(sp, m) {
  if (!sp) return "";
  const v = new Array(sp.n).fill(0);
  for (const c of m.cats) { const x = sp.perCat.get(c.k); if (x) for (let i = 0; i < sp.n; i++) v[i] += x[i]; }
  return sparkVettore(sp, v, m.k, true);
}
function sparkVettore(sp, v, k, piccolo) {
  if (!v || !v.some(x => Math.abs(x) > 1e-9)) return "";
  /* D-164: nell'SVG solo la forma (linea e area, spessore fisso con vector-effect). Pallino, guida e etichetta NON stanno
     piu' li' dentro: un SVG largo 1300 px ingrandiva testo e pallini di 4 volte e le etichette di piu' intervalli si
     sovrapponevano. Il pallino finale, la guida e il suggerimento sono elementi HTML di misura fissa, posizionati in %. */
  const W = 300, H = 64, PT = 6, PB = 6, n = v.length;
  const lo = Math.min(0, ...v), hi = Math.max(0, ...v), sc = hi - lo || 1;
  const X = i => (i + 0.5) * W / n, Y = x => PT + (hi - x) / sc * (H - PT - PB);
  const pts = v.map((x, i) => X(i).toFixed(1) + "," + Y(x).toFixed(1));
  const zero = Y(0).toFixed(1);
  const g = "<path class='sp-a' d='M" + X(0).toFixed(1) + "," + zero + " L" + pts.join(" L") + " L" + X(n - 1).toFixed(1) + "," + zero + " Z'/>"
    + (lo < 0 ? "<line class='sp-z' x1='0' x2='" + W + "' y1='" + zero + "' y2='" + zero + "'/>" : "")
    + "<polyline class='sp-l' points='" + pts.join(" ") + "'/>";
  const a = sp.intervalli[0].da, z = sp.intervalli[n - 1].a;
  /* D-261 (Walter, 16/11): il grafico blu resta sempre visibile su macro e categorie ma e' SOLO da guardare: niente suggerimento, guida o pallino al passaggio del
     mouse (prima c'erano, D-164). Resta il pallino dell'ultimo intervallo e, sotto, primo e ultimo giorno del periodo. */
  return "<span class='ct-g" + (piccolo ? " sm" : "") + "'><span class='sp-w' data-sp-n='" + n + "'>"
    + "<svg class='sp' viewBox='0 0 " + W + " " + H + "' preserveAspectRatio='none' role='img' aria-label='"
    + esc("Andamento della spesa di " + k + " nel periodo, " + n + " intervalli") + "'>" + g + "</svg>"
    + "<i class='sp-end' style='left:" + ((n - 0.5) / n * 100).toFixed(2) + "%;top:" + (Y(v[n - 1]) / H * 100).toFixed(1) + "%'></i></span>"
  + "<span class='ct-gd'><span>" + esc(M.dIT(a)) + "</span><span>" + esc(M.dIT(z)) + "</span></span></span>";
}
/* Le cifre di contorno della tessera della macro: quante categorie e quanti articoli */
function statMacro(m, venduto) {
  const nArt = m.cats.reduce((a, c) => a + c.subs.reduce((b, s) => b + s.refs.length, 0), 0);
  return "<span class='ct-s'><span><b>" + M.nfmt(m.cats.length, 0, 0) + "</b> " + (m.cats.length === 1 ? "categoria" : "categorie") + "</span>"
    + "<span><b>" + M.nfmt(nArt, 0, 0) + "</b> " + (nArt === 1 ? "articolo" : "articoli") + "</span>"
    + incidenzaVenduto(m.tot, venduto) + "</span>";
}
/* D-172: quanto pesa l'acquisto sul venduto dello stesso periodo («il food incide per il 20%»). Acquisto e venduto sono
   tutti e due senza IVA (imponibile). Senza fonte ricavi, o a venduto zero, il dato non c'e' e lo si dice: niente stima.
   Senza «Totali per categoria» (D-129) non si mostra: sarebbe la spesa di categoria per altra via. */
function incidenzaVenduto(acq, venduto) {
  if (!M.VEDE_TOT) return "";
  if (venduto == null || !(venduto > 0)) return "<span class='ct-inc' title='Manca il venduto del periodo: niente rapporto'>sul venduto: n/d</span>";
  return "<span class='ct-inc' title='" + esc("Acquisti di questo livello ÷ venduto del periodo (imponibile, senza IVA)") + "'>incide sul venduto per <b>"
    + M.nfmt(acq / venduto * 100, 1, 1) + "%</b></span>";
}
/* Le cifre di contorno della tessera: quanti articoli e sottocategorie ci sono, la sottocategoria che pesa di piu' */
function statCategoria(c, badge, venduto) {
  const nArt = c.subs.reduce((a, s) => a + s.refs.length, 0);
  const sub = c.subs.filter(s => s.k !== "—");
  const top = sub.length > 1 && c.tot > 0 ? sub[0] : null;
  return "<span class='ct-s'><span><b>" + M.nfmt(nArt, 0, 0) + "</b> " + (nArt === 1 ? "articolo" : "articoli") + "</span>"
    + (sub.length ? "<span><b>" + M.nfmt(sub.length, 0, 0) + "</b> " + (sub.length === 1 ? "sottocategoria" : "sottocategorie") + "</span>" : "")
    + incidenzaVenduto(c.tot, venduto)
    + (top && M.VEDE_TOT ? "<span class='ct-top'>pesa di più: <b>" + esc(top.k) + "</b> " + pct(top.tot / c.tot * 100) + "</span>" : "")
    + (badge || "") + "</span>";
}
function merceoBlock(r) {
  const cats = categorieArticoli(r);
  const tot = sum(cats, c => c.tot);
  const macro = macroArticoli(cats);

  /* Indice piatto di tutte le referenze con posizione gerarchica + emoji */
  const indice = indiceArticoli(macro);
  /* Le intestazioni sono leggere e restano indirizzabili dai filtri. Le tabelle e i loro
     benchmark si costruiscono solo quando il ramo foglia diventa visibile. */
  const tabelle = [];
  const tabella = (refs, totaleMacro, c, s, g, z) => {
    if (!refs.length) return "";
    const i = tabelle.push({ refs, totaleMacro, c, s, g, z }) - 1;
    return "<div data-merc-tab='" + i + "'></div>";
  };
  /* Le coppie descrizione + fornitore con una tendina di zona (D-090), per indice */
  const coppieZona = [];
  /* ...e quelle con una tendina dell'unita' di misura (D-093) */
  const coppieUnita = [];
  const senzaUm = M.haSenzaUnita ? M.haSenzaUnita(r, true) : false;
  /* ...e i cibi col peso da scegliere (D-114) */
  const coppiePk = [];
  const pesoDaFare = M.haPesoDaScegliere ? M.haPesoDaScegliere(r, true) : false;

  const sid   = "merc-srch-" + (Math.random() * 1e9 | 0);
  const sugId = sid + "-sug";
  const resId = sid + "-res";
  const catId = sid + "-cat";

  /* Lista categorie › sottocategorie › gruppi per il filtro laterale. Il gruppo e' la
     sotto-sotto-categoria (D-089): «🐙 Polpo» si sceglie da qui come «Molluschi cefalopodi». */
  const catList = [];
  for (const m of macro) {
    for (const c of m.cats) {
      const subs = c.subs.map(s => ({ k: s.k, n: nm("sottocategoria", s.k, c.k), emo: M.emoSub(s.k) || "",
        grps: s.grps.filter(g => g.k != null).map(g => ({ k: g.k, n: nm("gruppo", g.k), emo: M.emoGrp(g.k) || "" })) }));
      catList.push({ k: c.k, n: nm("categoria", c.k), macro: m.k, emo: M.emoCat(c.k) || "", subs });
    }
  }
  /* «Unità di misura mancante» e «Peso da scegliere» si scelgono dalla tendina come le altre sottocategorie */
  if (senzaUm || pesoDaFare) {
    let nc = catList.find(c => c.k === "Non classificato");
    if (!nc) catList.push(nc = { k: "Non classificato", n: "Non classificato", macro: M.MACRO_NC, emo: M.emoCat("Non classificato") || "", subs: [] });
    if (senzaUm) nc.subs.push({ k: SUB_UM, n: SUB_UM, emo: "📏", grps: [] });
    if (pesoDaFare) nc.subs.push({ k: SUB_PK, n: SUB_PK, emo: "⚖️", grps: [] });
  }

  /* Sotto il titolo Articoli si parte subito dai filtri. */
  let h = V._sezFissa("", "", "ar-merc")
    /* D-159: tutta la barra dei filtri (ordine, fornitore, ricerca, categoria) resta ferma in alto sotto la barra del
       periodo e il titolo della scheda, come il registro di Accessi: `data-fisso` e' il segno che views1.js legge per
       darle il `top` giusto (barra + titolo), `.art-fisso` e' lo sfondo opaco. */
    + "<div class='art-fisso' data-fisso><div style='display:flex;gap:8px;flex-wrap:wrap;align-items:center'>"
    /* Ordina referenze */
    + "<div style='display:flex;align-items:center;gap:4px;font-size:13.5px;color:var(--tx2)'>"
    + "Ordina:"
    + "<button data-merc-sort='nome' style='font:inherit;font-size:13.5px;padding:3px 8px;"
    + "border:1px solid var(--bd,#30363d);border-radius:4px;background:var(--panel2,#151b23);"
    + "color:var(--tx);cursor:pointer' title='Ordine alfabetico'>A→Z</button>"
    + "<div style='position:relative;display:inline-block'>"
    + "<button id='merc-forn-btn' data-merc-sort='fornitore' style='font:inherit;font-size:13.5px;padding:3px 8px;"
    + "border:1px solid var(--bd,#30363d);border-radius:4px;background:var(--panel2,#151b23);"
    + "color:var(--tx);cursor:pointer' title='Scegli fornitore'>Fornitore ▾</button>"
    + "<div id='merc-forn-pop' style='display:none;position:absolute;top:100%;left:0;margin-top:4px;"
    + "background:var(--panel2,#151b23);border:1px solid var(--bd,#e5e7eb);border-radius:6px;"
    + "box-shadow:0 8px 24px rgba(0,0,0,.5);z-index:9999;width:240px;padding:6px;box-sizing:border-box'>"
    + "<input id='merc-forn-inp' type='text' autocomplete='off' placeholder='Cerca fornitore\u2026'"
    + " style='width:100%;box-sizing:border-box;font:inherit;font-size:13.5px;border:1px solid var(--bd,#30363d);"
    + "border-radius:4px;padding:4px 8px;background:var(--panel,#0d1117);color:var(--tx);margin-bottom:6px'>"
    + "<div id='merc-forn-list' style='max-height:180px;overflow-y:auto;display:flex;flex-direction:column;gap:2px'></div>"
    + "</div>"
    + "</div>"
    + "</div>"
    /* Barra ricerca — occupa tutta la larghezza disponibile */
    + "<div style='position:relative;flex:1;min-width:220px'>"
    + "<input id='" + sid + "' type='text' autocomplete='off'"
    + " placeholder='Cerca prodotto, fornitore o categoria\u2026'"
    + " style='width:100%;box-sizing:border-box;font:inherit;border:1px solid var(--bd,#e5e7eb);"
    + "border-radius:6px;padding:7px 32px 7px 10px;background:var(--panel,#0d1117);color:var(--tx)'>"
    + "<button id='" + sid + "-clr' title='Cancella'"
    + " style='position:absolute;right:6px;top:50%;transform:translateY(-50%);font:inherit;"
    + "border:none;background:none;color:var(--tx2);cursor:pointer;padding:2px 4px;font-size:15.5px'>\u2715</button>"
    /* Dropdown suggerimenti — sotto il campo */
    + "<div id='" + sugId + "' style='display:none;position:absolute;top:100%;left:0;right:0;"
    + "margin-top:2px;background:var(--panel2,#151b23);border:1px solid var(--bd,#e5e7eb);"
    + "border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,.5);z-index:9999;"
    + "max-height:320px;overflow-y:auto'></div>"
    + "</div>"
    /* Select filtro categoria › sottocategoria, con la ✕ che la azzera (09/10): compare solo con
       una scelta fatta, come quella della ricerca serve solo con del testo scritto */
    + "<div style='display:flex;align-items:center;gap:2px;max-width:100%'>"
    + "<select id='" + catId + "' aria-label='Elenco categorie' style='font:inherit;border:1px solid var(--bd,#e5e7eb);"
    + "border-radius:6px;padding:7px 10px;background:var(--panel,#0d1117);color:var(--tx);cursor:pointer;max-width:100%'>"
    + "<option value=''>Elenco categorie</option>"
    + catList.map(c => {
        const emoC = c.emo ? c.emo + " " : "";
        const optCat = "<option value='cat:" + esc(c.k) + "'>" + emoC + esc(c.n) + "</option>";
        const optSubs = c.subs.map(s =>
          "<option value='sub:" + esc(c.k) + ":" + esc(s.k) + "'>"
          + "\u00a0\u00a0\u00a0" + (s.emo ? s.emo + " " : "") + esc(s.n) + "</option>"
          + s.grps.map(g => "<option value='grp:" + esc(c.k) + ":" + esc(s.k) + ":" + esc(g.k) + "'>"
            + "\u00a0\u00a0\u00a0\u00a0\u00a0\u00a0" + (g.emo ? g.emo + " " : "") + esc(g.n) + "</option>").join("")
        ).join("");
        return optCat + optSubs;
      }).join("")
    + "</select>"
    + "<button id='" + catId + "-clr' type='button' hidden title='Togli la categoria scelta' aria-label='Togli la categoria scelta'"
    + " style='font:inherit;border:none;background:none;color:var(--tx2);cursor:pointer;padding:4px 6px;font-size:15.5px'>\u2715</button>"
    + "</div>"
    + "</div></div>"
    + msBarraHtml();
  /* Modale dettaglio prodotto: overlay fisso a tutto schermo. FUORI dalla sezione (30/09): il
     contenuto di un <details> chiuso non si disegna, overlay fisso compreso, e un'apertura
     da fuori sembrerebbe un clic andato a vuoto. */
  const modale = modaleScheda(resId);

  const sp = M.VEDE_TOT ? serieCategorie(r) : null;
  /* il venduto del periodo in esame (imponibile dei ricavi), per l'incidenza degli acquisti di macro e categoria */
  const venduto = M.haRicavi ? sum(M.ricaviIn(r), x => x.imponibile) : null;
  let ncFatto = false;
  h += "<div class='macro-grid'>";
  for (const m of macro) {
    const ncM = m.k === M.MACRO_NC;
    const totaleMacro = ncM ? 0 : m.tot;
    const bm = budgetAlbero("macro", m.k, nm("macro", m.k), m.tot, r);
    /* Righe dell'albero: classe `mt` (cruscotto.html). Etichetta e importo stanno ai due capi
       della riga e, su uno schermo largo, l'occhio saltava di riga: ogni riga ha il suo bordo e
       le righe VISIBILI hanno colori alterni (zebraAlbero, 03/10, richiesta del cliente). */
    h += "<details class='lv lv-m" + (ncM ? " lv-nc" : "") + "' data-macro='" + esc(m.k) + "'>"
      + "<summary class='mt mt-m'>"
      + "<span><b" + (ncM ? " style='color:var(--bad)'" : "") + ">"
      + esc((M.emoMacro(m.k) ? M.emoMacro(m.k) + " " : "") + (ncM ? m.k : nm("macro", m.k))) + "</b></span>"
      + cifreMt(null, m.tot, tot, "del totale", V._pz && V._pz.eleggibile(m.k) ? V._pz.badge("m", m.k) : "")
      + sparkMacro(sp, m) + statMacro(m, venduto) + bm.pillola + "</summary>" + bm.editor
      /* il confronto dei prezzi col periodo precedente (D-154): si riempie all'apertura del riquadro */
      + (V._pz && V._pz.eleggibile(m.k) ? V._pz.segnaposto("m", m.k) : "");

    h += "<div class='cat-grid'>";
    for (const c of m.cats) {
      const nc = c.k === "Non classificato";
      /* una sola categoria nella macro: il suo riquadro non si vede (resta solo il contenitore, sempre aperto), le sottocategorie escono come tutte le altre */
      const uno = m.cats.length === 1 && !nc;
      const bc = budgetAlbero("categoria", c.k, nm("categoria", c.k), c.tot, r);
      h += "<details class='lv lv-c" + (nc ? " lv-nc" : "") + (uno && !bc.pillola ? " lv-uno" : "") + "' data-cat='" + esc(c.k) + "'" + (uno ? " open" : "") + ">"
        + "<summary class='mt mt-c'>"
        + "<span><b" + (nc ? " style='color:var(--bad)'" : "") + ">"
        + esc((M.emoCat(c.k) ? M.emoCat(c.k) + " " : "") + (nc ? c.k : nm("categoria", c.k))) + "</b></span>"
        + cifreMt(c.qta, c.tot, m.tot, "della macro")
        + sparkCategoria(sp, c.k)
        + statCategoria(c, V._pz && V._pz.eleggibile(m.k) && !nc ? V._pz.badge("c", c.k) : "", venduto) + bc.pillola + "</summary>" + bc.editor
        + (V._pz && V._pz.eleggibile(m.k) && !nc ? V._pz.segnaposto("c", c.k) : "");

      for (const s of c.subs) {
        const nomeSub = nc || s.k === "—" ? s.k : nm("sottocategoria", s.k, c.k);
        const percorso = BDG?.percorsi({ cat: c.k, sub: s.k });
        const bs = budgetAlbero("sottocategoria", percorso?.sottocategoria, nomeSub, s.tot, r);
        h += "<details class='lv lv-s' data-sub='" + esc(s.k) + "' data-sub-cat='" + esc(c.k) + "'>"
          + "<summary class='mt mt-s'>"
          + "<span><span class='mt-livello'>Sottocategoria</span>" + esc((M.emoSub(s.k) ? M.emoSub(s.k) + " " : "") + nomeSub)
          + "</span>"
          + cifreMt(s.qta, s.tot, c.tot, "della categoria") + bs.pillola + "</summary>" + bs.editor;

        /* Sottocategoria senza dettaglio (`grps` = un solo gruppo con `k === null`):
           tabella referenze diretta, senza livello gruppo. */
        const senzaDett = s.grps.length === 1 && s.grps[0].k == null;
        if (senzaDett) { h += tabella(s.refs, totaleMacro) + "</details>"; continue; }

        for (const g of s.grps) {
          const nome = g.k == null ? "(senza gruppo)" : g.k;
          const em = g.k == null ? "❓" : M.emoGrp(g.k);
          const nomeGruppo = g.k == null ? nome : nm("gruppo", g.k);
          const bg = budgetAlbero("gruppo", BDG?.percorsi({ cat: c.k, sub: s.k, grp: g.k }).gruppo, nomeGruppo, g.tot, r);
          h += "<details data-grp='" + esc(nome) + "' data-grp-sub='" + esc(s.k) + "' data-grp-cat='" + esc(c.k) + "'"
            + " class='lv lv-g'>"
            + "<summary class='mt mt-g'>"
            + "<span><span class='mt-livello'>Gruppo</span>" + esc((em ? em + " " : "") + nomeGruppo) + "</span>"
            + cifreMt(g.qta, g.tot, s.tot, "della sottocategoria") + bg.pillola + "</summary>" + bg.editor;
          /* QUINTO LIVELLO (D-089): il gruppo diviso per zona (Polpo › Senegal). Il totale del
             gruppo resta sopra, intero: «quanti polpi ho comprato» si legge li', «da dove» qui. */
          if (!g.zone.length) { h += tabella(g.refs, totaleMacro, c, s, g) + "</details>"; continue; }
          for (const z of g.zone) {
            h += "<details class='lv lv-z' data-zona='" + esc(z.k) + "'>"
              + "<summary class='mt mt-z'>"
              + "<span" + (z.nd ? " style='color:var(--tx2)'" : "") + ">" + (z.nd ? "❔ " : z.altro ? "➕ " : "🔹 ") + esc(z.k) + "</span>"
              + cifreMt(z.qta, z.tot, g.tot, "del gruppo") + "</summary>"
              + tabella(z.refs, totaleMacro, c, s, g, z) + "</details>";
          }
          h += "</details>";
        }
        h += "</details>";
      }
      if (nc) { h += blocUnita(senzaUm) + blocPeso(pesoDaFare); ncFatto = true; }
      h += "</details>";
    }
    h += "</div></details>";
  }
  /* Nessuna riga Non classificato nel periodo, ma prodotti senza unita' (o col peso da scegliere) si': la
     categoria si apre lo stesso, con le sole sottocategorie di lavoro e nessun importo da sommare. */
  if (!ncFatto && (senzaUm || pesoDaFare))
    h += "<details class='lv lv-m lv-nc' data-macro='" + esc(M.MACRO_NC) + "'>"
      + "<summary class='mt mt-m'><span><b style='color:var(--bad)'>"
      + esc((M.emoMacro(M.MACRO_NC) ? M.emoMacro(M.MACRO_NC) + " " : "") + M.MACRO_NC) + "</b></span><span></span></summary>"
      + "<div class='cat-grid'><details class='lv lv-c lv-nc' data-cat='Non classificato'>"
      + "<summary class='mt mt-c'><span><b style='color:var(--bad)'>"
      + esc((M.emoCat("Non classificato") ? M.emoCat("Non classificato") + " " : "") + "Non classificato")
      + "</b></span><span></span></summary>" + blocUnita(senzaUm) + blocPeso(pesoDaFare) + "</details></div></details>";

  /* Il riepilogo per macro che stava qui in fondo e' stato tolto il 06/10: ripeteva le righe
     delle macro dell'albero qui sopra, con gli stessi numeri. */
  /* IL CESTINO (richiesta del cliente 26/10): le «Note» di fattura (righe a 0 € con un promemoria del fornitore) non sono articoli e
     non stanno nell'albero; qui sotto, chiuso, si vedono con la fattura da cui vengono. */
  const note = M.noteCestino ? M.noteCestino(r).filter(rigaVisibileArticoli) : [];
  const pCest = M.cestinoVoci ? cestinoArticoli() : [];
  const titoloCest = [pCest.length ? num(pCest.length) + (pCest.length === 1 ? " prodotto" : " prodotti") : "",
    note.length ? num(note.length) + (note.length === 1 ? " nota di fattura" : " note di fattura") : ""].filter(Boolean).join(" · ");
  const cestino = note.length || pCest.length
    ? "<details class='dt' id='ar-cestino' style='margin-top:14px'><summary>🗑 Cestino · " + titoloCest + "</summary><div class='dtb'>"
      + (pCest.length ? cestinoProdottiHtml(pCest) : "")
      + (note.length ? "<div class='sd' style='margin:" + (pCest.length ? "14px" : "0") + " 0 6px'>Righe senza spesa in cui il fornitore scrive un promemoria (es. «Note: ritirare vuoti»): "
        + "non sono articoli e non entrano in Articoli né nei prezzi. Clic su una riga: apre la fattura.</div>"
        + tbl(["Data", "Fornitore", "Fattura", "Nota"], note.map(n => ({
          rowAttr: n.sdi && M.urlFattura ? "data-ff-url='" + escA(M.urlFattura(n.sdi, n.descrizione || n.prodotto)) + "' title='Clic sulla riga: apre la fattura originale'" : "",
          _cls: n.sdi && M.urlFattura ? "ff-click" : undefined,
          c: ["<span class='p' style='white-space:nowrap'>" + esc(dIT(n.data)) + "</span>", "<span class='p'>" + esc(n.fornitore || "") + "</span>",
            "<span class='p sm'>" + esc(n.num || "n/d") + "</span>", "<span class='p'>" + esc(n.descrizione || n.prodotto || "") + "</span>"] }))) : "")
      + "</div></details>" : "";
  return { html: h + "</div>" + cestino + V._sezFissaChiude + modale, indice, tabelle, r, catList, sid, sugId, resId, catId, coppieZona, coppieUnita, coppiePk };
}

/* I prodotti nel cestino (Walter, 31/10): uscito un prodotto da Articoli, prezzi e alert, qui si vede con i giorni che restano per
   ripristinarlo. Dopo 30 giorni non si ripristina piu' e sparisce dall'elenco (l'esclusione resta). Ripristinare ricarica la pagina:
   le righe del prodotto erano state tolte dalla memoria del browser. */
const dopoCestino = giorni => giorni === 1 ? "ultimo giorno" : giorni + " giorni";
function cestinoProdottiHtml(voci) {
  const per = new Map();                        // un prodotto puo' avere piu' descrizioni: si mostra una volta per (prodotto, quando)
  for (const v of voci) { const k = v.prodotto + "|" + v.quando.slice(0, 16); if (!per.has(k)) per.set(k, { v, coppie: [] }); per.get(k).coppie.push(v); }
  const gruppi = [...per.values()];
  return "<div class='sd' style='margin:0 0 6px'>Prodotti messi nel cestino: sono fuori da Articoli, prezzi e alert (anche per le fatture che arriveranno). "
    + "Per 30 giorni si ripristinano; dopo restano esclusi per sempre.</div>"
    + tbl(["Prodotto", "Fornitore", "Categoria", "Rimasti", ""], gruppi.map((g, i) => ({
      c: ["<span class='p'>" + esc(g.v.prodotto) + "</span>", "<span class='p sm'>" + esc([...new Set(g.coppie.map(c => c.fornitore))].join(", ")) + "</span>",
        "<span class='p sm'>" + esc(g.v.categoria || "—") + "</span>", "<span class='p sm'>" + esc(dopoCestino(g.v.giorni)) + "</span>",
        PUO_BASE ? "<button type='button' class='sa-btn' data-cest-rip='" + i + "'>↩ Ripristina</button>" : ""] })))
    .replace("<table", "<table data-cest-t");
}
function agganciaCestino(card) {
  if (card._cest) return;
  card._cest = true;
  card.addEventListener("click", function (e) {
    const b = e.target.closest && e.target.closest("button[data-cest-rip]");
    if (!b || !card.contains(b) || b.disabled) return;
    const voci = cestinoArticoli();
    const per = new Map();
    for (const v of voci) { const k = v.prodotto + "|" + v.quando.slice(0, 16); if (!per.has(k)) per.set(k, []); per.get(k).push(v); }
    const g = [...per.values()][+b.dataset.cestRip];
    if (!g) return;
    b.disabled = true; b.textContent = "…";
    postPb({ cestino: g.map(v => ({ azione: "ripristina", descrizione: v.descrizione, fornitore: v.fornitore })) })
      .then(function (j) { M.cestinoScritto(j.scritto); M.ricaricaVista(); },
        function (err) { b.disabled = false; b.textContent = "↩ Ripristina"; alert("Non ripristinato: " + (err && err.message ? err.message : "errore")); });
  });
}

/* Colori alterni sulle righe dell'albero che SI VEDONO, in ordine dall'alto (03/10). Una regola
   CSS sui fratelli sbaglierebbe appena si apre un ramo: la macro e la sua prima categoria
   finirebbero dello stesso colore. Quindi si ricalcola a ogni apertura, chiusura o filtro. */
function zebraAlbero(card) {
  let n = 0;
  card.querySelectorAll("summary.mt").forEach(s => {
    let vis = true;
    for (let p = s.parentElement; p && p !== card; p = p.parentElement) {
      if (p.hidden || (p.style && p.style.display === "none")) { vis = false; break; }
      if (p !== s.parentElement && p.tagName === "DETAILS" && !p.open) { vis = false; break; }
    }
    s.classList.toggle("z1", vis && n++ % 2 === 1);
  });
}
function agganciaZebra(card) {
  let t = 0;
  /* D-169: cio' che si vede cambia solo aprendo/chiudendo un ramo («toggle») o dalla barra dei filtri; prima si rifaceva a ogni
     clic, casella o tasto dentro Articoli (rivisita tutte le testate dell'albero ogni volta) */
  const rifai = e => {
    if (e.type !== "toggle" && !(e.target.closest && e.target.closest(".art-fisso"))) return;
    clearTimeout(t); t = setTimeout(() => zebraAlbero(card), 0);
  };
  ["toggle", "change", "input", "click"].forEach(ev => card.addEventListener(ev, rifai, true));
  zebraAlbero(card);
}

/* D-158, FISARMONICA (richiesta del cliente 20/10): al clic su una macro, una categoria, una sottocategoria, un gruppo o
   una zona si chiude quella aperta prima (lo stesso livello, stesso genitore, con tutto cio' che aveva aperto dentro) e
   la voce cliccata viene portata al CENTRO della finestra. Vale solo per il clic dell'utente: le aperture fatte dai filtri
   (fornitore, categoria scelta, ricerca) restano com'erano. Se la voce aperta e' piu' alta della finestra se ne mostra
   la testata nel quarto alto, con il contenuto sotto. */
function agganciaFisarmonica(card) {
  if (card._fisarm) return;
  card._fisarm = true;
  card.addEventListener("click", function (e) {
    const sm = e.target.closest && e.target.closest("summary.mt");
    if (!sm || !card.contains(sm) || e.target.closest("a, button, input, select, textarea")) return;
    const d = sm.parentElement;
    if (!d || d.tagName !== "DETAILS" || d.open || !d.classList.contains("lv")) return;   // chiudere non sposta niente
    Array.from(d.parentElement.children).forEach(f => {
      if (f === d || f.tagName !== "DETAILS" || !f.open || !f.classList.contains("lv")) return;
      f.querySelectorAll("details[open]").forEach(x => { x.open = false; });
      f.open = false;
    });
    /* il "toggle" arriva DOPO il clic (il browser apre il <details> a fine evento): lo si ascolta adesso; poi una
       breve attesa, perche' i ricalcoli (zebra, riquadro dei prezzi) hanno gia' girato */
    d.addEventListener("toggle", function () {
      if (d.open) setTimeout(() => centraVoce(d, sm), 60);
    }, { once: true });
  });
}
function centraVoce(d, sm) {
  if (!d.isConnected || !d.open) return;
  /* cio' che resta fermo in alto: la barra del periodo (sempre della stessa altezza, D-160) e i filtri di Articoli */
  const barra = document.getElementById("mdz-barra"), tit = d.closest(".sez-fissa, .sez");
  const fi = tit && tit.querySelector("[data-fisso]");
  const sopra = (barra ? barra.offsetHeight : 0) + (fi ? fi.offsetHeight : 0) + 8;
  const vis = window.innerHeight - sopra;
  const r = d.getBoundingClientRect();
  let dy;
  if (r.height <= vis - 24) dy = r.top - (sopra + (vis - r.height) / 2);          // sta tutta: al centro
  else dy = sm.getBoundingClientRect().top - (sopra + vis * 0.2);                 // piu' alta della finestra: testata in alto
  if (Math.abs(dy) < 4) return;
  const piano = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollBy({ top: dy, behavior: piano ? "auto" : "smooth" });
}

/* Aggancia la logica autocomplete dopo che il DOM è nel documento.
   Separato dall'HTML perché innerHTML non esegue <script>. */
/* I filtri di Articoli sopravvivono al ridisegno (07/10, richiesta del cliente): cambiare il
   periodo rifa' la vista da capo, e prima ricerca, categoria, fornitore e A→Z tornavano vuoti.
   Vivono qui, fuori dalla vista, finche' la pagina non si ricarica (come AL_FILTRI e CFR_SEL). */
const MERC_STATO = { q: "", cat: "", forn: "", az: false, col: null };   // col: { k, dir } = ordine scelto dal nome di una colonna
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.referenze = () => { MERC_STATO.q = ""; };
function merceoAfter(mb) {
  const inp = document.getElementById(mb.sid);
  const sug = document.getElementById(mb.sugId);
  const res     = document.getElementById(mb.resId);
  const resInner = document.getElementById(mb.resId + "-inner") || res;
  const clr = document.getElementById(mb.sid + "-clr");
  const catSel = document.getElementById(mb.catId);
  const catClr = document.getElementById(mb.catId + "-clr");
  if (!inp || !sug || !res) return;
  /* In cima, prima di chiunque la legga: il blocco sort qui sotto costruisce la lista
     fornitori da `idx`. Una `const` letta sopra la sua riga non vale undefined, lancia
     ReferenceError (TDZ): merceoAfter moriva li' e ricerca, filtro categoria, A→Z e
     click sulle referenze restavano senza listener (24/09, commit dc53bf2). */
  const idx = mb.indice;
  let ripristinaBarra = null;
  let azzeraFornitoreVista = null;      // la imposta il blocco del filtro fornitore, piu' sotto

  const card = inp.closest(".sez, .card");
  const perArticolo = [], perRamo = new Map();
  const hostVisibile = (host, controllaApertura) => {
    for (let p = host; p && p !== card; p = p.parentElement) {
      if (p.hidden || p.style.display === "none" || (controllaApertura && p.tagName === "DETAILS" && !p.open)) return false;
    }
    return !!host;
  };
  const ospiti = card ? [...card.querySelectorAll("[data-merc-tab]")] : [];
  for (const host of ospiti) {
    const tab = mb.tabelle[+host.dataset.mercTab];
    for (const rf of tab.refs) perArticolo[rf._i] = host;
    for (let d = host.closest("details.lv"); d; d = d.parentElement.closest("details.lv")) {
      let r = perRamo.get(d);
      if (!r) perRamo.set(d, r = []);
      r.push(host);
    }
  }
  const rispondeNelRamo = (d, fn) => (perRamo.get(d) || []).some(host => mb.tabelle[+host.dataset.mercTab].refs.some(rf => fn(idx[rf._i])));
  const rigaVisibile = i => hostVisibile(perArticolo[i], false) && delForn(idx[i]);
  let monta = () => {}, avvia = () => {}, dopoFiltro = () => {};

  /* ---- A→Z e filtro fornitore referenze ---- */
  if (card) {
    const fornBtn = document.getElementById("merc-forn-btn");
    const fornPop = document.getElementById("merc-forn-pop");
    const fornInp = document.getElementById("merc-forn-inp");
    const fornListEl = document.getElementById("merc-forn-list");

    /* Estrai lista univoca di tutti i fornitori ordinati */
    const fornSet = new Set();
    idx.forEach(x => { (x.fornitori || []).forEach(f => { if (f) fornSet.add(f); }); });
    const tuttiFornitori = Array.from(fornSet).sort((a, b) => a.localeCompare(b));

    /* L'ordine originale di ogni tabella si registra al montaggio. */
    const tbodies = new Map();
    const albero = Array.from(card.querySelectorAll("details")).filter(d => !res.contains(d));
    const apertiDalFiltro = new Set();

    function coloraBtn(btn, attivo) {
      if (!btn) return;
      btn.style.background = attivo ? "var(--acc,#58a6ff)" : "var(--panel2,#151b23)";
      btn.style.color = attivo ? "var(--su-acc,#0d1117)" : "var(--tx)";
      btn.style.borderColor = attivo ? "var(--acc,#58a6ff)" : "var(--bd,#30363d)";
    }

    const nomeDi = tr => { const x = idx[+tr.dataset.i]; return x ? String(x.nome).toUpperCase() : ""; };
    /* D-155: l'ordine alfabetico vale anche per i RAMI, non solo per gli articoli: categorie, sottocategorie, gruppi
       e zone dello stesso livello si dispongono A→Z, cosi' «Gambero», «Gambero panato», «Gambero rosa», «Gambero
       rosso»… stanno uno accanto all'altro. Le macro restano nell'ordine del config (FOOD per prima) e le voci di
       lavoro (unita' mancante, peso da scegliere, «senza gruppo», zona non indicata/altro) restano dove sono. */
    const chiaveAz = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
    const nomeRamo = d => d.dataset.cat != null && d.classList.contains("lv-c") ? nm("categoria", d.dataset.cat)
      : d.classList.contains("lv-s") ? nm("sottocategoria", d.dataset.sub, d.dataset.subCat) : d.classList.contains("lv-g") ? nm("gruppo", d.dataset.grp)
      : d.classList.contains("lv-z") ? d.dataset.zona : "";
    const ramoFisso = d => d.hasAttribute("data-sub-um") || d.hasAttribute("data-sub-pk") || d.dataset.grp === "(senza gruppo)" || d.classList.contains("lv-nc")
      || (d.classList.contains("lv-z") && /^[❔➕]/.test((d.querySelector(":scope > summary") || {}).textContent || ""));
    const genitori = new Set();
    albero.forEach(d => { if (d.classList.contains("lv") && !d.classList.contains("lv-m") && d.parentElement) genitori.add(d.parentElement); });
    const ramiDefault = new Map();
    genitori.forEach(p => {
      const ds = Array.from(p.children).filter(c => c.tagName === "DETAILS" && c.classList.contains("lv") && !ramoFisso(c));
      if (ds.length > 1) ramiDefault.set(p, ds);
    });
    function ordinaRami() {
      ramiDefault.forEach((def, p) => {
        /* i segnaposto nelle posizioni di ADESSO (non in quelle di default), poi ogni ramo va al suo posto */
        const ora = Array.from(p.children).filter(c => def.indexOf(c) >= 0);
        const segni = ora.map(d => { const m = document.createComment(""); p.insertBefore(m, d); return m; });
        const ord = def.slice();
        if (MERC_STATO.az) ord.sort((a, b) => chiaveAz(nomeRamo(a)).localeCompare(chiaveAz(nomeRamo(b)), "it", { numeric: true }));
        ord.forEach((d, i) => { segni[i].replaceWith(d); });
      });
    }
    function ordinaTabella(def, tb) {
      const ord = def.slice();
      if (MERC_STATO.col) {
        const C = MERC_STATO.col, at = "data-sort-" + C.k, txt = C.k === "forn";
        const v = tr => { const t = tr.getAttribute(at); return txt ? String(t || "") : (t === null || t === "" ? null : Number(t)); };
        ord.sort((a, b) => {
          const x = v(a), y = v(b);
          if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
          return C.dir * (txt ? chiaveAz(x).localeCompare(chiaveAz(y), "it", { numeric: true }) : x - y);
        });
      } else if (MERC_STATO.az) ord.sort((a, b) => chiaveAz(nomeDi(a)).localeCompare(chiaveAz(nomeDi(b)), "it", { numeric: true }));
      if (ord.some((tr, i) => tb.children[i] !== tr)) for (const tr of ord) tb.appendChild(tr);
    }
    function ordinaRighe() {
      tbodies.forEach(ordinaTabella);
      ordinaRami();
      segnaOrdine();
      zebraAlbero(card);
    }
    /* la freccia «Articolo ▾» di ogni tabella: un menu per scegliere fra spesa e alfabetico (D-155) */
    const menuOrd = document.createElement("div");
    menuOrd.className = "mt-ord-menu"; menuOrd.setAttribute("role", "menu"); menuOrd.hidden = true;
    menuOrd.innerHTML = "<button type='button' role='menuitemradio' data-ord='spesa'>Per spesa <small>la più alta prima</small></button>"
      + "<button type='button' role='menuitemradio' data-ord='az'>Alfabetico <small>A→Z, anche categorie e gruppi</small></button>";
    document.body.appendChild(menuOrd);
    function segnaOrdine(root = card) {
      menuOrd.querySelectorAll("button").forEach(b => b.setAttribute("aria-checked", String((b.dataset.ord === "az") === !!MERC_STATO.az)));
      root.querySelectorAll("[data-merc-ord]").forEach(b => { b.classList.toggle("on", !!MERC_STATO.az && !MERC_STATO.col); });
      root.querySelectorAll("[data-merc-col]").forEach(b => {
        const on = !!MERC_STATO.col && MERC_STATO.col.k === b.dataset.mercCol;
        b.classList.toggle("on", on); b.dataset.dir = on ? (MERC_STATO.col.dir > 0 ? "su" : "giu") : "";
      });
      const bz = card.querySelector("[data-merc-sort='nome']");
      if (bz) { coloraBtn(bz, !!MERC_STATO.az); bz.title = MERC_STATO.az ? "Torna all'ordine di default (spesa)" : "Ordine alfabetico"; }
    }
    const chiudiOrd = () => { menuOrd.hidden = true; };
    /* il nome di una colonna ordina le righe di ogni tabella: un clic in un verso, il secondo nell'altro, il terzo torna all'ordine di prima */
    card.addEventListener("click", function (e) {
      const b = e.target.closest && e.target.closest("[data-merc-col]");
      if (!b || !card.contains(b)) return;
      e.stopPropagation();
      const k = b.dataset.mercCol, txt = k === "forn", C = MERC_STATO.col;
      MERC_STATO.col = !C || C.k !== k ? { k, dir: txt ? 1 : -1 } : C.dir === (txt ? 1 : -1) ? { k, dir: -C.dir } : null;
      ordinaRighe();
    });
    card.addEventListener("click", function (e) {
      const b = e.target.closest && e.target.closest("[data-merc-ord]");
      if (!b) return;
      e.stopPropagation();
      if (!menuOrd.hidden && menuOrd._da === b) return chiudiOrd();
      const r = b.getBoundingClientRect();
      menuOrd._da = b; menuOrd.hidden = false;
      menuOrd.style.top = Math.round(r.bottom + 4) + "px";
      menuOrd.style.left = Math.max(8, Math.min(Math.round(r.left), window.innerWidth - menuOrd.offsetWidth - 8)) + "px";
      segnaOrdine();
    });
    menuOrd.addEventListener("click", function (e) {
      const o = e.target.closest("button[data-ord]");
      if (!o) return;
      MERC_STATO.az = o.dataset.ord === "az"; MERC_STATO.col = null;
      chiudiOrd(); ordinaRighe();
    });
    document.addEventListener("click", function fuoriOrd(e) {
      if (!menuOrd.isConnected) { document.removeEventListener("click", fuoriOrd); return; }
      if (!menuOrd.hidden && !menuOrd.contains(e.target)) chiudiOrd();
    });
    document.addEventListener("keydown", function escOrd(e) {
      if (!menuOrd.isConnected) { document.removeEventListener("keydown", escOrd); return; }
      if (e.key === "Escape") chiudiOrd();
    });
    /* merceoAfter gira a ogni render: il menu vecchio sta nel body e va tolto con la card vecchia */
    if (window._MEDUZA_MENU_ORD && window._MEDUZA_MENU_ORD.isConnected) window._MEDUZA_MENU_ORD.remove();
    window._MEDUZA_MENU_ORD = menuOrd;

    /* Filtro, non ordinamento: con un fornitore scelto restano SOLO i suoi prodotti, nella
       loro gerarchia; i rami senza sue righe spariscono, quelli con righe si aprono.
       Il confronto e' su TUTTI i fornitori della referenza, non sul primo che la tabella
       mostra: un prodotto comprato anche da altri sparirebbe senza avvisi.
       `hidden` e non `style.display`, che e' del filtro categoria: cosi' i due si sommano. */
    function filtraFornitore() {
      const F = MERC_STATO.forn.toUpperCase();
      const conRighe = new Set();
      if (F) for (const d of perRamo.keys()) if (rispondeNelRamo(d, delForn)) conRighe.add(d);
      tbodies.forEach(rows => rows.forEach(tr => { tr.hidden = !delForn(idx[+tr.dataset.i]); }));
      albero.forEach(d => {
        d.hidden = !!F && !conRighe.has(d);
        if (F && !d.hidden && !d.open) { d.open = true; apertiDalFiltro.add(d); }
      });
      /* Tolto il filtro si richiude solo cio' che il filtro aveva aperto. */
      if (!F) { apertiDalFiltro.forEach(d => { d.open = d.classList.contains("lv-uno"); }); apertiDalFiltro.clear(); }
      pianificaVisibili();
    }

    let selezione = null, carrelloPronto = false;
    monta = host => {
      if (!host || host.firstElementChild || !card.isConnected || !hostVisibile(host, true)) return;
      const { refs, totaleMacro, c, s, g, z } = mb.tabelle[+host.dataset.mercTab];
      host.innerHTML = (g ? bnBarra(refs, c, s, g, z, mb.r) : "")
        + refTbl(refs, z ? { z, g, s, c, coppie: mb.coppieZona } : null, totaleMacro, mb.r);
      const tb = host.querySelector("tbody"), rows = [...tb.rows];
      tbodies.set(tb, rows);
      if (MERC_STATO.forn) rows.forEach(tr => { tr.hidden = !delForn(idx[+tr.dataset.i]); });
      if (MERC_STATO.az || MERC_STATO.col) { ordinaTabella(rows, tb); segnaOrdine(host); }
      agganciaBaseInputs(host);
      if (selezione) selezione(host);
      if (host.querySelector("button[data-cart]")) {
        const OR = window.MEDUZA_ORDINI;
        if (OR?.segna) {
          if (carrelloPronto) OR.segna(host, idx, false);
          else {
            OR.segna(card, idx, true);
            if (OR.carica) OR.carica(false).then(() => { if (card.isConnected) OR.segna(card, idx, false); });
          }
          carrelloPronto = true;
        }
      }
    };

    /* Il clic su una foglia monta la tabella nello stesso evento: il primo disegno
       del ramo aperto contiene già i prodotti. Filtri e ripristini (toggle) usano la coda. */
    const pendenti = new Set();
    let frame = 0;
    const svuota = () => {
      frame = 0;
      if (!card.isConnected || !card.closest("section.on")) { pendenti.clear(); return; }
      const inizio = performance.now();
      for (const host of pendenti) {
        pendenti.delete(host); monta(host);
        if (performance.now() - inizio >= 8) break;
      }
      if (pendenti.size) frame = requestAnimationFrame(svuota);
    };
    function pianifica(insieme) {
      for (const host of insieme) if (!host.firstElementChild && hostVisibile(host, true)) pendenti.add(host);
      if (pendenti.size && !frame) frame = requestAnimationFrame(svuota);
    }
    const pianificaVisibili = () => pianifica(ospiti);
    dopoFiltro = pianificaVisibili;
    avvia = riprendiSelezione => {
      selezione = riprendiSelezione;
      card.addEventListener("click", e => {
        const sm = e.target.closest?.("summary.mt");
        const d = sm?.parentElement;
        if (!d || d.open || e.defaultPrevented || e.target.closest("a,button,input,select,textarea")) return;
        const host = d.querySelector(":scope > [data-merc-tab]");
        if (!host || host.firstElementChild) return;
        // Dopo i gestori del clic (inclusa la fisarmonica), ma prima del prossimo disegno.
        e.preventDefault();
        d.open = true;
        monta(host);
      });
      card.addEventListener("toggle", e => {
        const d = e.target;
        if (!d.open || !d.classList.contains("lv") || !hostVisibile(d, true)) return;
        pianifica(perRamo.get(d) || []);
      }, true);
    };

    function renderFornList(filtro) {
      if (!fornListEl) return;
      const fl = (filtro || "").trim().toLowerCase();
      /* data-forn-i = posizione in tuttiFornitori, non il nome: un nome con l'apostrofo,
         dentro un attributo tra apici, arriverebbe troncato e il filtro non troverebbe nulla. */
      const matchForn = tuttiFornitori
        .map((f, i) => ({ f, i }))
        .filter(o => !fl || o.f.toLowerCase().includes(fl));
      let itemsHtml = "<div data-forn-i='-1' style='padding:4px 8px;font-size:13.5px;cursor:pointer;border-radius:4px;"
        + (!MERC_STATO.forn ? "background:var(--panel,#0d1117);font-weight:600;" : "")
        + "color:var(--tx)'>Tutti i fornitori</div>";
      itemsHtml += matchForn.map(o => {
        const sel = MERC_STATO.forn && MERC_STATO.forn.toUpperCase() === o.f.toUpperCase();
        return "<div data-forn-i='" + o.i + "' style='padding:4px 8px;font-size:13.5px;cursor:pointer;border-radius:4px;"
          + (sel ? "background:var(--acc,#58a6ff);color:var(--su-acc,#0d1117);font-weight:600;" : "color:var(--tx);")
          + "' onmouseover='if(!this.dataset.sel)this.style.background=\"var(--panel,#0d1117)\"' "
          + "onmouseout='if(!this.dataset.sel)this.style.background=\"\"' "
          + (sel ? "data-sel='1'" : "") + ">" + esc(o.f) + "</div>";
      }).join("");
      if (!matchForn.length && fl) {
        itemsHtml += "<div style='padding:6px 8px;font-size:12.5px;color:var(--tx2)'>Nessun fornitore trovato</div>";
      }
      fornListEl.innerHTML = itemsHtml;
      fornListEl.querySelectorAll("[data-forn-i]").forEach(function (el) {
        el.onmousedown = function (e) {
          e.preventDefault();
          const i = +el.dataset.fornI;
          const val = i >= 0 ? tuttiFornitori[i] || "" : "";
          MERC_STATO.forn = val;
          if (fornBtn) {
            fornBtn.textContent = val ? "Fornitore: " + val + " ▾" : "Fornitore ▾";
          }
          coloraBtn(fornBtn, !!val);
          filtraFornitore();
          if (fornPop) fornPop.style.display = "none";
        };
      });
    }

    /* A→Z e' un interruttore: il secondo click torna all'ordine di default. Non azzera
       il fornitore: i prodotti di un fornitore si leggono anche in ordine alfabetico. */
    const sortNomeBtn = card.querySelector("[data-merc-sort='nome']");
    if (sortNomeBtn) {
      sortNomeBtn.addEventListener("click", function () {
        MERC_STATO.az = !MERC_STATO.az; MERC_STATO.col = null;
        coloraBtn(sortNomeBtn, MERC_STATO.az);
        sortNomeBtn.title = MERC_STATO.az ? "Torna all'ordine di default (spesa)" : "Ordine alfabetico";
        ordinaRighe();
      });
    }

    if (fornBtn && fornPop) {
      fornBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        const isOpen = fornPop.style.display === "block";
        if (isOpen) {
          fornPop.style.display = "none";
        } else {
          fornPop.style.display = "block";
          if (fornInp) {
            fornInp.value = "";
            renderFornList("");
            fornInp.focus();
          }
        }
      });

      if (fornInp) {
        fornInp.addEventListener("input", function () {
          renderFornList(fornInp.value);
        });
      }

      /* merceoAfter gira a ogni render della tab: un listener su document che non si
         stacca si somma a ogni re-render e tiene in vita la card vecchia intera. */
      document.addEventListener("click", function chiudiPop(e) {
        if (!fornPop.isConnected) { document.removeEventListener("click", chiudiPop); return; }
        if (!fornPop.contains(e.target) && e.target !== fornBtn) {
          fornPop.style.display = "none";
        }
      });
    }
    /* Dopo il ridisegno: fornitore e A→Z come li si era lasciati. Un fornitore che nel periodo
       nuovo non ha articoli si toglie, invece di lasciare un albero vuoto senza spiegazione. */
    /* toglie il filtro fornitore: tutti i rami e le righe tornano visibili, il bottone torna spento */
    azzeraFornitoreVista = function () {
      MERC_STATO.forn = "";
      if (fornBtn) fornBtn.textContent = "Fornitore ▾";
      coloraBtn(fornBtn, false);
      filtraFornitore();
    };
    ripristinaBarra = function () {
      if (MERC_STATO.forn && !tuttiFornitori.some(f => f.toUpperCase() === MERC_STATO.forn.toUpperCase())) MERC_STATO.forn = "";
      if (MERC_STATO.forn) {
        if (fornBtn) fornBtn.textContent = "Fornitore: " + MERC_STATO.forn + " ▾";
        coloraBtn(fornBtn, true);
        filtraFornitore();
      }
      if (MERC_STATO.az && sortNomeBtn) {
        coloraBtn(sortNomeBtn, true);
        sortNomeBtn.title = "Torna all'ordine di default (spesa)";
        ordinaRighe();
      } else if (MERC_STATO.col) ordinaRighe();
    };
  }

  /* Pannello dettaglio referenza: usato sia dalla ricerca autocomplete sia dal click
     sulle righe della tabella. Accetta un oggetto x dall'indice merceo. */
  function mostra(x) {
    sug.style.display = "none";
    inp.value = MERC_STATO.q = x.nome;
    _mostraPannello(x);
  }

  /* EVIDENZIA DOVE STA (richiesta del cliente 24/10): scelto o cliccato un articolo, nell'albero si apre il suo ramo, i
     livelli che lo contengono (macro, categoria, sottocategoria, gruppo, zona) prendono un riquadro, la riga si colora e
     la vista ci va sopra. La scheda ci sta davanti: chiudendola si ritrova l'articolo, non «tante righe tutte uguali».
     Si toglie alla ricerca successiva, alla ✕ o a un altro articolo. */
  function togliEvidenza() {
    card && card.querySelectorAll(".evid, .evid-fine, .evid-riga").forEach(el => el.classList.remove("evid", "evid-fine", "evid-riga"));
  }
  function evidenzia(x) {
    if (!card) return null;
    togliEvidenza();
    const i = idx.indexOf(x);
    const host = perArticolo[i];
    if (!host) return null;
    const lv = [];
    for (let p = host; p && p !== card; p = p.parentElement) {
      if (p.hidden || (p.style && p.style.display === "none")) p.style.display = "";
      if (p.tagName === "DETAILS") { p.open = true; if (p.classList.contains("lv") || p.hasAttribute("data-grp")) lv.push(p); }
    }
    monta(host);
    const tr = host.querySelector("tr[data-i='" + i + "']");
    if (!tr) return null;
    lv.forEach((d, n) => d.classList.add(n === 0 ? "evid-fine" : "evid", "evid"));
    tr.classList.add("evid-riga");
    card._evidRow = tr;
    return tr;
  }
  function vaiAllEvidenza() {
    const tr = card && card._evidRow;
    if (!tr || !tr.isConnected) return;
    zebraAlbero(card);
    const piano = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    tr.scrollIntoView({ block: "center", behavior: piano ? "auto" : "smooth" });
  }

  /* la scheda vive fuori (schedaArticolo): qui le si passa il contenitore di Articoli */
  function _mostraPannello(x) {
    schedaArticolo(x, { res, inner: resInner, id: mb.resId, chiudi: () => { chiudiOverlay(); vaiAllEvidenza(); } });
    if (evidenzia(x)) vaiAllEvidenza();
  }


  /* Confronto senza maiuscole ne' accenti: "caffe" deve trovare «Caffè». */
  const nrm = v => String(v == null ? "" : v).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  /* Quanto bene un nome risponde alla ricerca: 0 identico, 1 comincia cosi', 2 una sua parola
     comincia cosi', 3 la contiene da qualche parte, -1 no. */
  function voto(nome, q) {
    const n = nrm(nome);
    if (!q || !n) return -1;
    if (n === q) return 0;
    if (n.startsWith(q)) return 1;
    if ((" " + n).indexOf(" " + q) >= 0) return 2;
    return n.indexOf(q) >= 0 ? 3 : -1;
  }

  /* I LIVELLI della merceologia come risultati di ricerca (06/10, richiesta del cliente):
     cercando "burrata" la prima voce e' la sottocategoria «Burrata e stracciatella», non uno
     dei suoi articoli. Macro, categoria, sottocategoria e gruppo, con quanti articoli e quanta
     spesa ci stanno sotto (contati sull'indice, cioe' sul periodo scelto). */
  /* Con un fornitore scelto (07/10) contano solo i suoi articoli: un livello in cui lui non
     vende niente non si propone, e i conteggi sono i suoi. */
  const delForn = x => !MERC_STATO.forn
    || (x.fornitori || []).some(f => String(f).toUpperCase() === MERC_STATO.forn.toUpperCase());
  const _livelliDi = new Map();
  function livelliDi() {
    const kf = MERC_STATO.forn.toUpperCase();
    if (_livelliDi.has(kf)) return _livelliDi.get(kf);
    const livelli = [];
    const visti = new Map();
    for (const x of idx) {
      if (!delForn(x)) continue;
      const voci = [
        { liv: "macro", et: "macro", nome: x.macro, vis: x.nMacro, emo: x.emoMacro, k: "m\u0000" + x.macro, path: [] },
        { liv: "cat", et: "categoria", nome: x.cat, vis: x.nCat, emo: x.emoCat, k: "c\u0000" + x.cat,
          val: "cat:" + x.cat, path: [x.nMacro] },
        { liv: "sub", et: "sottocategoria", nome: x.sub, vis: x.nSub, emo: x.emoSub, k: "s\u0000" + x.cat + "\u0000" + x.sub,
          val: "sub:" + x.cat + ":" + x.sub, path: [x.nMacro, x.nCat] },
      ];
      if (x.grp != null) voci.push({ liv: "grp", et: "gruppo", nome: x.grp, vis: x.nGrp, emo: x.emoGrp,
        k: "g\u0000" + x.cat + "\u0000" + x.sub + "\u0000" + x.grp,
        val: "grp:" + x.cat + ":" + x.sub + ":" + x.grp, path: [x.nMacro, x.nCat, x.nSub] });
      for (const v of voci) {
        if (v.nome == null || v.nome === "" || v.nome === "—") continue;
        let w = visti.get(v.k);
        if (!w) {
          w = Object.assign(v, { cat: x.cat, sub: x.sub, cnt: { n: 0, tot: 0 } });
          visti.set(v.k, w);
          livelli.push(w);
        }
        w.cnt.n++; w.cnt.tot += x.tot || 0;
      }
    }
    _livelliDi.set(kf, livelli);
    return livelli;
  }
  const ORD_LIV = { macro: 0, cat: 1, sub: 2, grp: 3 };
  function calcLivelli(q) {
    const L = leggiQ(q), ql = L.ql;
    if (!ql || L.nc) return [];
    /* risponde se lo dice il nome mostrato o quello di sistema; vale il voto migliore dei due */
    const migliore = v => { const a = voto(v.vis || v.nome, ql), b = voto(v.nome, ql); return a < 0 ? b : b < 0 ? a : Math.min(a, b); };
    return livelliDi().map(v => ({ v, s: migliore(v) })).filter(o => o.s >= 0)
      .sort((a, b) => a.s - b.s || ORD_LIV[a.v.liv] - ORD_LIV[b.v.liv] || b.v.cnt.tot - a.v.cnt.tot)
      .slice(0, 8).map(o => o.v);
  }
  /* Scelto un livello: lo filtra la tendina categoria (che si allinea, cosi' si vede quale
     filtro e' attivo e lo si toglie da li'), poi il ramo si apre e viene a schermo. La macro
     nella tendina non c'e': si toglie il filtro e si apre lei. */
  function vaiALivello(v) {
    const card = inp.closest(".sez, .card");
    sug.style.display = "none";
    inp.value = MERC_STATO.q = "";
    const val = v.liv === "macro" ? "" : v.val;
    if (catSel) catSel.value = val;
    MERC_STATO.cat = val;
    applicaFiltroGerarchia(val);
    segnaCat();
    if (!card) return;
    const el = [...card.querySelectorAll("details")].find(d =>
      v.liv === "macro" ? d.dataset.macro === v.nome
      : v.liv === "cat" ? d.dataset.cat === v.nome
      : v.liv === "sub" ? d.dataset.sub === v.nome && d.dataset.subCat === v.cat
      : d.dataset.grp === v.nome && d.dataset.grpSub === v.sub && d.dataset.grpCat === v.cat);
    if (!el) return;
    for (let p = el; p && p !== card; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true;
    el.scrollIntoView({ block: "center" });
  }

  /* hits: tutti i risultati che matchano, senza limite.
     selVal = valore grezzo del select ("", "cat:X", "sub:X:Y")
     Con un fornitore scelto si cerca SOLO fra i suoi articoli (07/10, richiesta del cliente):
     la barra e il fornitore sono un filtro solo, non due che si contraddicono. */
  /* Un articolo risponde alla ricerca se la contiene nel nome, in un fornitore o in uno dei livelli sopra di lui */
  function rispondeA(x, ql, senzaForn) {
    return !ql
      || nrm(x.nome).includes(ql)
      || (!senzaForn && x.fornitori && x.fornitori.some(f => nrm(f).includes(ql)))
      || nrm(x.cat).includes(ql)
      || nrm(x.sub).includes(ql)
      || (x.grp != null && nrm(x.grp).includes(ql))
      || (x.nCat && nrm(x.nCat).includes(ql))
      || (x.nSub && nrm(x.nSub).includes(ql))
      || (x.nGrp && nrm(x.nGrp).includes(ql))
      || (x.nMacro && nrm(x.nMacro).includes(ql))
      || (x.zona != null && nrm(x.zona).includes(ql));
  }
  /* LE NOTE DI CREDITO NON SONO NELLA RICERCA NORMALE (Walter, 28/11). Un articolo fatto solo di righe negative non compare; le note di un prodotto si
     cercano scrivendo «nota credito», «nota di credito» (o «note…») prima o dopo il nome: «nota di credito mozzarella», «mozzarella nota credito».
     Allora restano gli articoli che hanno almeno una nota, cercati per il resto del testo. */
  const RX_NC = /\bnot[ae]\s+(?:di\s+)?credit[oi]\b/;
  const leggiQ = q => { const n = nrm(q), nc = RX_NC.test(n); return { nc, ql: (nc ? n.replace(RX_NC, " ") : n).replace(/\s+/g, " ").trim() }; };
  const soloNC = x => { const rr = x.rr || []; return rr.length > 0 && rr.every(r => r.nc || r.totale < 0); };
  function calcHits(q, selVal) {
    const L = leggiQ(q), ql = L.ql;
    const hits = idx.filter(x => {
      if (!delForn(x)) return false;
      if (L.nc ? !(x.ncN > 0) : soloNC(x)) return false;
      const matchQ = rispondeA(x, ql);
      let matchSel = true;
      if (selVal && selVal.startsWith("cat:")) {
        matchSel = x.cat === selVal.slice(4);
      } else if (selVal && selVal.startsWith("sub:")) {
        const parts = selVal.slice(4).split(":");
        matchSel = x.cat === parts[0] && x.sub === parts[1];
      } else if (selVal && selVal.startsWith("grp:")) {
        const parts = selVal.slice(4).split(":");
        matchSel = x.cat === parts[0] && x.sub === parts[1] && x.grp === parts.slice(2).join(":");
      }
      return matchQ && matchSel;
    });
    /* prima gli articoli il cui NOME risponde meglio; a pari voto resta l'ordine di spesa */
    const vn = x => { const v = voto(x.nome, ql); return v < 0 ? 9 : v; };
    return hits.map((x, i) => ({ x, i, v: vn(x) })).sort((a, b) => a.v - b.v || a.i - b.i).map(o => o.x);
  }

  /* LA RICERCA MOSTRA I PRODOTTI RECENTI (Walter, 16/11): solo quelli ordinati negli ultimi 3 mesi (contati dall'ultimo giorno dei dati); sotto, una freccia apre
     «Prodotti ordinati oltre 3 mesi fa». Un articolo senza date di riga conta come recente (non si nasconde per un dato che manca). */
  const MESI_RECENTI = 3;
  const sogliaRecenti = (() => {
    const e = D.meta && D.meta.periodo && D.meta.periodo.a;
    if (!e) return "";
    const d = M.dparse(e); d.setMonth(d.getMonth() - MESI_RECENTI);
    return M.isoD(d);
  })();
  const ultimoAcq = x => {
    if (x._ult === undefined) { let u = ""; for (const r of x.rr || []) if (r.data && r.data > u) u = r.data; x._ult = u; }
    return x._ult;
  };
  const eRecente = x => { const u = ultimoAcq(x); return !sogliaRecenti || !u || u >= sogliaRecenti; };
  let vecchiAperti = false;
  /* «nota credito [prodotto]»: l'elenco e' fatto di NOTE, non di prodotti: data, fornitore, numero, prodotto e importo di ogni nota di credito dei
     prodotti che rispondono al resto del testo. Si aggiorna mentre si scrive; un clic apre il prodotto con la sua sezione «Note di credito» aperta. */
  const NOTE_MAX = 40;
  function elencoNote(prodotti) {
    const note = [];
    for (const x of prodotti) for (const r of x.righeAll || []) if (r.nc || r.totale < 0) note.push({ x, r });
    note.sort((a, b) => (a.r.data < b.r.data ? 1 : a.r.data > b.r.data ? -1 : 0));
    if (!note.length) {
      sug.innerHTML = "<div style='padding:10px 12px;font-size:14px;color:var(--tx2)'>Nessuna nota di credito trovata" + (leggiQ(inp.value).ql ? " per «" + esc(leggiQ(inp.value).ql) + "»" : "") + ".</div>";
      sug._hits = []; sug._liv = []; sug._note = [];
      sug.style.display = "block"; sug.scrollTop = 0;
      return;
    }
    const mostrate = note.slice(0, NOTE_MAX);
    sug.innerHTML = "<div style='padding:7px 12px;font-size:12.5px;font-weight:600;text-transform:uppercase;letter-spacing:.4px;color:var(--acc,#58a6ff);border-bottom:1px solid var(--bd,#e5e7eb)'>Note di credito · "
      + num(note.length) + (note.length > NOTE_MAX ? " (le ultime " + NOTE_MAX + ": scrivi il prodotto per restringere)" : "") + "</div>"
      + mostrate.map((o, i) => "<div data-n='" + i + "' style='padding:8px 12px;cursor:pointer;border-bottom:1px solid var(--bd,#e5e7eb)'>"
        + "<div style='display:flex;justify-content:space-between;gap:10px;align-items:baseline'><b style='font-size:14.5px'>" + esc(o.x.nome) + "</b>"
        + "<b class='dn' style='white-space:nowrap'>" + esc(num(o.r.totale, 2)) + " €</b></div>"
        + "<div style='font-size:13px;color:var(--tx2);margin-top:2px'>Nota " + esc(o.r.num || "n/d") + " · " + esc(dIT(o.r.data)) + " · " + esc(o.r.fornitore || "")
        + (o.r.qty ? " · " + esc(num(o.r.qty, 2)) + (o.x.unita ? " " + esc(o.x.unita) : "") : "") + "</div></div>").join("");
    sug.style.display = "block"; sug.scrollTop = 0;
    sug._hits = []; sug._liv = []; sug._note = mostrate;
    sug.querySelectorAll("[data-n]").forEach(el => {
      el.onmousedown = e => {
        e.preventDefault();
        const o = sug._note[+el.dataset.n];
        mostra(o.x);
        const dnc = resInner && resInner.querySelector("details[id$='-nc']");
        if (dnc) { dnc.open = true; dnc.scrollIntoView({ block: "center" }); }
      };
    });
  }
  function aggiornaSug(q) {
    const selVal = catSel ? catSel.value : "";
    if (!q) { sug.style.display = "none"; vecchiAperti = false; return; }
    const tuttiHits = calcHits(q, selVal);
    const nVecchi = tuttiHits.filter(x => !eRecente(x)).length;
    const hits = tuttiHits.filter(eRecente).concat(tuttiHits.filter(x => !eRecente(x)));
    const nRec = hits.length - nVecchi;
    if (leggiQ(q).nc) return elencoNote(tuttiHits);
    const liv = calcLivelli(q);
    if (!hits.length && !liv.length) { sug.style.display = "none"; return; }
    const pm = (e, t) => (e ? e + " " : "") + esc(t);
    sug.innerHTML = liv.map((v, i) =>
      "<div data-l='" + i + "' style='padding:8px 12px;cursor:pointer;border-bottom:1px solid var(--bd,#e5e7eb);"
      + "border-left:3px solid var(--acc,#58a6ff);background:var(--panel,#0d1117)'>"
      + "<div style='font-weight:700;font-size:14.5px'>" + pm(v.emo, v.vis || v.nome)
      + " <span style='font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.4px;"
      + "color:var(--acc,#58a6ff);margin-left:4px'>" + v.et + "</span></div>"
      + "<div style='font-size:13.5px;color:var(--tx2);margin-top:2px'>"
      + (v.path.length ? v.path.map(esc).join(" › ") + " · " : "")
      + num(v.cnt.n) + (v.cnt.n === 1 ? " articolo" : " articoli") + " · " + M.totCat(eur(v.cnt.tot)) + "</div></div>"
    ).join("") + (() => {
      const riga = (x, i) => "<div data-i='" + i + "' style='padding:8px 12px;cursor:pointer;"
        + "border-bottom:1px solid var(--bd,#e5e7eb)'>"
        + "<div style='font-weight:600;font-size:14.5px'>" + esc(x.nome) + "</div>"
        + "<div style='margin-top:2px'>" + breadcrumb(x)
        + (x.fornitori.length ? "<span style='font-size:12.5px;color:var(--tx2)'> \u00b7 " + esc(x.fornitori[0]) + "</span>" : "")
        + "</div></div>";
      const rec = hits.slice(0, nRec).map((x, i) => riga(x, i)).join(""), vec = hits.slice(nRec).map((x, i) => riga(x, nRec + i)).join("");
      if (!vec) return rec;
      return rec + (nRec ? "" : "<div style='padding:8px 12px;font-size:13.5px;color:var(--tx2);border-bottom:1px solid var(--bd,#e5e7eb)'>Nessun prodotto ordinato negli ultimi " + MESI_RECENTI + " mesi.</div>")
        + "<div data-vecchi-t style='padding:8px 12px;cursor:pointer;font-size:13.5px;font-weight:600;color:var(--acc,#58a6ff);border-bottom:1px solid var(--bd,#e5e7eb);display:flex;align-items:center;gap:6px;user-select:none'>"
        + "<span data-vecchi-f aria-hidden='true' style='display:inline-block;transition:transform .15s'>\u25b8</span>Prodotti ordinati oltre " + MESI_RECENTI + " mesi fa <span style='font-weight:400;color:var(--tx2)'>(" + num(nVecchi) + ")</span></div>"
        + "<div data-vecchi style='display:none'>" + vec + "</div>";
    })();
    sug.style.display = "block";
    sug.scrollTop = 0;
    /* Salva hits correnti sul nodo per il click */
    sug._hits = hits;
    sug._liv = liv;
    sug.querySelectorAll("[data-i]").forEach(el => {
      el.onmousedown = e => { e.preventDefault(); mostra(sug._hits[+el.dataset.i]); };
    });
    sug.querySelectorAll("[data-l]").forEach(el => {
      el.onmousedown = e => { e.preventDefault(); vaiALivello(sug._liv[+el.dataset.l]); };
    });
    /* la freccia dei prodotti vecchi: apre e chiude senza togliere il fuoco dal campo (mousedown, come le altre righe) */
    const tv = sug.querySelector("[data-vecchi-t]"), bv = sug.querySelector("[data-vecchi]");
    if (tv && bv) {
      const mostraV = () => { bv.style.display = vecchiAperti ? "block" : "none"; const f = tv.querySelector("[data-vecchi-f]"); if (f) f.style.transform = vecchiAperti ? "rotate(90deg)" : ""; };
      mostraV();
      tv.onmousedown = e => { e.preventDefault(); vecchiAperti = !vecchiAperti; mostraV(); };
    }
  }

  /* Filtra la gerarchia visibile in base alla selezione categoria/sottocategoria.
     Non tocca il dropdown di ricerca — sono due controlli indipendenti. */
  function applicaFiltroGerarchia(val) {
    const card = inp.closest(".sez, .card");
    if (!card) return;
    card.querySelectorAll("[data-grp]").forEach(el => { el.style.display = ""; });
    if (!val) {
      card.querySelectorAll("[data-cat]").forEach(el => { el.style.display = ""; });
      card.querySelectorAll("[data-sub]").forEach(el => { el.style.display = ""; });
      dopoFiltro();
      return;
    }
    /* Apre la macro parent di un [data-cat]: risale l'albero DOM fino al primo <details>
       che non ha data-cat (cioè è il <details> della macro). */
    function apriMacroParent(catEl) {
      let p = catEl.parentElement;
      while (p && p !== card) {
        if (p.tagName === "DETAILS" && !p.hasAttribute("data-cat")) { p.open = true; return; }
        p = p.parentElement;
      }
    }
    if (val.startsWith("cat:")) {
      const cat = val.slice(4);
      card.querySelectorAll("[data-cat]").forEach(el => {
        if (el.dataset.cat === cat) {
          el.style.display = "";
          el.open = true;
          apriMacroParent(el);
        } else {
          el.style.display = "none";
        }
      });
      card.querySelectorAll("[data-sub]").forEach(el => { el.style.display = ""; });
    } else if (val.startsWith("sub:") || val.startsWith("grp:")) {
      /* `grp:` = la sotto-sotto-categoria (D-089): stessa apertura della sottocategoria, poi
         dentro di lei resta visibile e aperto il solo gruppo scelto, con le sue zone. */
      const parts = val.slice(4).split(":");
      const cat = parts[0], sub = parts[1];
      if (val.startsWith("grp:")) {
        const grp = parts.slice(2).join(":");
        card.querySelectorAll("[data-grp]").forEach(el => {
          const mio = el.dataset.grpCat === cat && el.dataset.grpSub === sub;
          if (mio && el.dataset.grp === grp) { el.style.display = ""; el.open = true; }
          else if (mio) el.style.display = "none";
        });
      }
      card.querySelectorAll("[data-cat]").forEach(el => {
        if (el.dataset.cat === cat) {
          el.style.display = "";
          el.open = true;
          apriMacroParent(el);
        } else {
          el.style.display = "none";
        }
      });
      card.querySelectorAll("[data-sub]").forEach(el => {
        if (el.dataset.subCat === cat && el.dataset.sub === sub) {
          el.style.display = "";
          el.open = true;
        } else {
          el.style.display = "none";
        }
      });
    }
    dopoFiltro();
  }

  function chiudiOverlay() {
    res.style.display = "none";
    document.body.style.overflow = "";
    document.documentElement.classList.remove("mdz-scheda");
    if (res._escHandler) {
      document.removeEventListener("keydown", res._escHandler);
      res._escHandler = null;
    }
  }

  /* 26/10, richiesta del cliente: cercando un nome NUOVO la ricerca va sempre su TUTTE le categorie e su tutti i fornitori. La categoria
     e il fornitore scelti prima non restano appiccicati e non restringono in silenzio i risultati: appena si scrive, si azzerano. */
  function azzeraFiltriRicerca() {
    if (MERC_STATO.cat || (catSel && catSel.value)) {
      MERC_STATO.cat = ""; if (catSel) catSel.value = "";
      applicaFiltroGerarchia(""); segnaCat();
    }
    if (MERC_STATO.forn) {
      if (azzeraFornitoreVista) azzeraFornitoreVista(); else MERC_STATO.forn = "";
    }
  }
  /* L'ALBERO SEGUE LA RICERCA (Walter, 29/10: «se ho aperto mazzancolle e cerco "pat" deve chiudere già il gruppo mazzancolle»).
     Mentre si scrive, un ramo aperto (macro, categoria, sottocategoria, gruppo, zona) RESTA aperto se le lettere c'entrano con lui:
     il suo nome le contiene, o le contiene il nome di un ramo sopra di lui (tutto cio' che sta sotto «Mazzancolla» e' Mazzancolla),
     o uno degli articoli che ci stanno dentro risponde alla ricerca (nome del prodotto o dei rami; il fornitore conta solo se nessun nome risponde). Altrimenti SI CHIUDE, con cio' che
     aveva aperto dentro. Solo chiude: non apre rami (per saltare a un livello c'e' la tendina dei suggerimenti) e a campo vuoto non
     tocca niente (cancellando il testo l'albero resta com'e'). */
  function seguiRicerca(q) {
    const ql = leggiQ(q).ql;
    if (!ql || !card) return;
    const testa = d => {
      const sp = d.querySelector(":scope > summary > span");
      return (sp ? nrm(sp.textContent) : "") + " " + nrm([d.dataset.macro, d.dataset.cat, d.dataset.sub, d.dataset.grp, d.dataset.zona].filter(Boolean).join(" "));
    };
    /* i rami aperti subito sotto d (le categorie stanno dentro .cat-grid, non sono figli diretti della macro) */
    const rami = d => Array.from(d.querySelectorAll("details.lv[open]")).filter(c => c.parentElement.closest("details.lv") === d);
    /* Per decidere se tenere aperto un ramo contano i NOMI (prodotto e rami), non il fornitore: un fornitore che vende mezzo catalogo
       (o il cui nome contiene «pat») terrebbe aperto qualunque gruppo in cui ha una riga, anche se il prodotto cercato e' un altro. */
    /* ...a meno che nessun nome (prodotto o ramo) risponda da nessuna parte: allora si sta cercando un fornitore e contano i fornitori */
    const senzaForn = idx.some(x => rispondeA(x, ql, true));
    const conRisposta = d => rispondeNelRamo(d, x => x && rispondeA(x, ql, senzaForn));
    const passa = d => {
      if (testa(d).includes(ql)) return;                       // il suo nome risponde: tutto il suo ramo e' pertinente
      if (!conRisposta(d)) {
        d.querySelectorAll("details[open]:not(.lv-uno)").forEach(f => { f.open = false; });
        if (!d.classList.contains("lv-uno")) d.open = false;
        else rami(d).forEach(passa);
        return;
      }
      rami(d).forEach(passa);                                  // qualcosa dentro risponde: si guarda ramo per ramo
    };
    Array.from(card.querySelectorAll("details.lv-m")).filter(d => d.open && !res.contains(d)).forEach(passa);
  }
  inp.oninput = () => { MERC_STATO.q = inp.value; if (inp.value) azzeraFiltriRicerca(); chiudiOverlay(); togliEvidenza(); aggiornaSug(inp.value); seguiRicerca(inp.value); };
  inp.onblur  = () => { setTimeout(() => { sug.style.display = "none"; }, 150); };
  inp.onfocus = () => { if (inp.value) aggiornaSug(inp.value); };
  /* La ✕ della categoria si vede solo con una categoria scelta */
  const segnaCat = () => { if (catClr) catClr.hidden = !(catSel && catSel.value); };
  if (clr) clr.onclick = () => {
    inp.value = MERC_STATO.q = "";
    if (catSel) { catSel.value = MERC_STATO.cat = ""; applicaFiltroGerarchia(""); segnaCat(); }
    sug.style.display = "none";
    chiudiOverlay();
    togliEvidenza();
  };
  if (catSel) catSel.onchange = () => { MERC_STATO.cat = catSel.value; applicaFiltroGerarchia(catSel.value); segnaCat(); };
  if (catClr && catSel) catClr.onclick = () => { catSel.value = MERC_STATO.cat = ""; applicaFiltroGerarchia(""); segnaCat(); };
  /* Si chiama DOPO che la vista ha richiuso l'albero: prima, la chiusura disferebbe le aperture
     del filtro. La ricerca torna scritta ma senza tendina aperta: nessuno l'ha chiesta. Una
     categoria che nel periodo nuovo non c'e' si toglie. */
  function ripristina() {
    inp.value = MERC_STATO.q;
    if (catSel && MERC_STATO.cat) {
      catSel.value = MERC_STATO.cat;
      if (catSel.value !== MERC_STATO.cat) MERC_STATO.cat = catSel.value = "";
      else applicaFiltroGerarchia(MERC_STATO.cat);
    }
    segnaCat();
    if (ripristinaBarra) ripristinaBarra();
  }
  return { apriDettaglio: _mostraPannello, ripristina, rigaVisibile, avvia,
    montaAperti: () => { for (const host of ospiti) monta(host); } };
}

/* =========================================================== SCHEDA DELL'ARTICOLO
 * Fuori da merceoAfter dall'08/10 (D-102): la stessa scheda si apre da Articoli e dal Confronto di
 * Alert prezzi («ogni prodotto si puo' cliccare e aprire ottenendo la stessa vista che appare col
 * clic in Articoli»). K = il contenitore: { res: overlay, inner: pannello, id, chiudi() }. */
function breadcrumb(x) {
  const pm = (e, t) => (e ? e + "\u00a0" : "") + esc(t);
  return "<span class='sa-bc' style='font-size:13.5px;color:var(--tx2)'>"
    + pm(x.emoMacro, x.nMacro || x.macro) + " \u203a "
    + pm(x.emoCat, x.nCat || x.cat) + " \u203a "
    + pm(x.emoSub, x.nSub || x.sub)
    + (x.grp != null ? " \u203a " + pm(x.emoGrp, x.nGrp || x.grp) : "")
    + (x.zona != null ? " \u203a " + pm("🔹", x.zona) : "") + "</span>";
}
/* ================= «📂 Sposta» (D-144): il prodotto in un'altra categoria › sottocategoria › gruppo =========
   Tre tendine a cascata, ognuna con le voci che esistono (config, fatture, scelte a mano) e «➕ Nuova…» che
   apre un campo; una categoria nuova chiede la macro. La scelta vale per tutte le coppie descrizione +
   fornitore del prodotto, e per le fatture che arriveranno (app.js `applicaClassi`). */
const SP_NUOVA = "__nuova__", SP_NESSUNO = "__nessuno__", SENZA_SUB = "—";
/* «categoria › sottocategoria › gruppo» a parole, senza i pezzi che non ci sono (ne' «null» ne' il segnaposto «—») */
const viaTesto = (c, s, g) => [c, s && s !== SENZA_SUB ? s : null, g].filter(Boolean).join(" › ");
const _spSel = "font:inherit;font-size:13.5px;padding:4px 6px;border-radius:5px;border:1px solid var(--line);"
  + "background:var(--sa-bg);color:var(--tx);max-width:100%";
/* Le tre tendine a cascata (categoria › sottocategoria › gruppo, ognuna con «➕ Nuova…»): le usa lo «Sposta» della scheda
   di un articolo e la barra della selezione multipla (D-167). Gli attributi `data-sp-*` si cercano dentro il riquadro che le
   contiene, quindi due riquadri nella stessa pagina non si disturbano. */
function tendineHtml(extra, opz) {
  const campo = (id, ph) => "<input type='text' data-sp-" + id + " maxlength='120' placeholder='" + escA(ph) + "' hidden"
    + " style='" + _spSel + ";min-width:180px'>"
    /* l'emoji della voce nuova (Walter, 31/10): facoltativa, accanto al nome */
    + "<input type='text' data-sp-" + id.replace(/-n$/, "-e") + " maxlength='8' placeholder='😀' hidden title='Emoji della voce nuova (facoltativa)' aria-label='Emoji'"
    + " style='" + _spSel + ";width:52px;text-align:center'>";
  const etich = t => "<span style='font-size:11px;letter-spacing:.04em;color:var(--tx2);display:block;margin-bottom:2px'>" + t + "</span>";
  const conSg = !!(opz && opz.sg);
  /* una sola riga (classe sp-riga: sotto i 640 px di larghezza torna a capo, altrimenti le tendine diventano illeggibili) */
  return "<div class='sp-riga'>"
    + "<label>" + etich("CATEGORIA") + "<select data-sp-cat style='" + _spSel + "'></select> " + campo("cat-n", "nome della categoria nuova")
    + " <select data-sp-macro hidden style='" + _spSel + "' title='La macro della categoria nuova'></select></label>"
    + "<label>" + etich("SOTTOCATEGORIA") + "<select data-sp-sub style='" + _spSel + "'></select> " + campo("sub-n", "nome della sottocategoria nuova") + "</label>"
    + "<label>" + etich("GRUPPO") + "<select data-sp-grp style='" + _spSel + "'></select> " + campo("grp-n", "nome del gruppo nuovo") + "</label>"
    + (conSg ? "<label>" + etich("SOTTOGRUPPO") + "<select data-sp-sg style='" + _spSel + "'></select> " + campo("sg-n", "nome del sottogruppo nuovo") + "</label>" : "")
    + (extra || "")
    + "</div>";
}
/* `dentro` (D-237, Walter 13/11: «tasto sottogruppo e unità e quantità visibili all'interno della cartella Sposta, non all'esterno»):
   i tasti «📍 Sottogruppo» e «⚖️ Unità e quantità» e i loro pannelli stanno in fondo al pannello «Sposta»; fuori resta il solo «📂 Sposta».
   Il pannello si apre da solo se uno dei due era aperto (la scheda si ridisegna dopo ogni salvataggio). */
function spostaHtml(x, cl, dentro) {
  if (!cl) return "";
  const ora = cl.ora, auto = cl.auto;
  const via = (c, s, g) => esc(viaTesto(c, s, g));
  const d = dentro || {};
  return "<div class='sa-sp' data-sp" + (d.aperto ? "" : " hidden") + " style='margin:10px 0;padding:10px 12px;border:1px solid var(--acc);"
    + "border-radius:8px;background:var(--sa-k)'>"
    + "<div style='font-size:13.5px;margin-bottom:8px'><div><b>Organizza il prodotto</b> · ora in " + via(ora.c, ora.s, ora.g)
    + (cl.man && categoriaVisibile(auto.c) ? " <span class='p sm'>(spostato a mano; l'automatica lo metterebbe in " + via(auto.c, auto.s, auto.g) + ")</span>" : "")
    + "</div></div>"
    + "<div class='ed-r'><div class='ed-c'>" + tendineHtml("", { sg: window.ZONE_VOCI_OK !== false }) + "</div>"
    + "<div class='ed-az'><button type='button' class='sa-btn on' data-sp-ok style='background:#238636;border-color:#238636;color:#fff'>Salva</button>"
    + "<button type='button' class='sa-btn' data-sp-no>Annulla</button></div></div>"
    + "<div style='display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px'>"
    + (cl.man ? "<button type='button' class='sa-btn' data-sp-auto>Torna all'automatica</button>" : "")
    + "<span class='p sm' data-sp-st></span></div>"
    + "<div class='p sm' style='margin-top:6px'>Vale per le " + "fatture di questo prodotto, anche quelle che arriveranno, "
    + "per tutti i dispositivi.</div>"
    + (d.sgBtn || d.uqBtn || d.ceBtn ? "<div data-sp-altri style='display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px;padding-top:10px;border-top:1px solid var(--line)'>"
      + (d.sgBtn || "") + (d.uqBtn || "") + (d.ceBtn || "") + "</div>" + (d.sgPan || "") + (d.uqPan || "") : "")
    + "</div>";
}
/* Dà vita alle tendine di `box`. `ora` = { c, s, g } da cui partire, oppure null (selezione multipla: nessun punto di
   partenza, la categoria va scelta). `leggi()` valida la scelta e la restituisce; l'errore e' gia' una frase. */
function agganciaTendine(box, ora) {
  const q = s => box.querySelector(s);
  const sCat = q("[data-sp-cat]"), sSub = q("[data-sp-sub]"), sGrp = q("[data-sp-grp]"), sMac = q("[data-sp-macro]");
  const iCat = q("[data-sp-cat-n]"), iSub = q("[data-sp-sub-n]"), iGrp = q("[data-sp-grp-n]");
  const eCat = q("[data-sp-cat-e]"), eSub = q("[data-sp-sub-e]"), eGrp = q("[data-sp-grp-e]");
  const sSg = q("[data-sp-sg]"), iSg = q("[data-sp-sg-n]"), eSg = q("[data-sp-sg-e]");
  if (eSg) eSg.remove();      // il sottogruppo non ha l'emoji
  const A = M.alberoClassi().filter(c => categoriaVisibile(c.c, c.macro));
  const opt = (v, t, sel) => "<option value='" + escA(v) + "'" + (sel ? " selected" : "") + ">" + esc(t) + "</option>";
  /* le categorie per macro, nell'ordine delle macro */
  const perM = new Map();
  for (const c of A) { if (!perM.has(c.macro)) perM.set(c.macro, []); perM.get(c.macro).push(c); }
  sCat.innerHTML = (ora ? "" : opt("", "— scegli la categoria —", true))
    + [...perM.entries()].map(([m, cs]) => "<optgroup label='" + escA((M.emoMacro(m) ? M.emoMacro(m) + " " : "") + nm("macro", m)) + "'>"
      + cs.map(c => opt(c.c, (M.emoCat(c.c) ? M.emoCat(c.c) + " " : "") + nm("categoria", c.c), !!ora && c.c === ora.c)).join("") + "</optgroup>").join("")
    + opt(SP_NUOVA, "➕ Nuova categoria…");
  sMac.innerHTML = (M.MACRO_ORDINE || []).filter(m => m !== M.MACRO_NC && M.voceArticoliVisibile("macro", m)).map(m => opt(m, m, !!ora && m === M.macroDiCat(ora.c))).join("");
  const nodo = c => A.find(y => y.c === c) || null;
  const mostra = (i, si, e) => { i.hidden = !si; if (e) e.hidden = !si; if (si) i.focus(); };
  const senzaCat = () => sCat.value === "";
  function subs(scelta) {
    if (senzaCat()) {
      sSub.innerHTML = opt("", "— prima la categoria —", true);
      mostra(iSub, false, eSub);
      return grp(null);
    }
    const c = sCat.value === SP_NUOVA ? null : nodo(sCat.value);
    /* la sottocategoria e' facoltativa: «senza sottocategoria» e' la prima voce e la scelta di partenza se non ce n'e' una gia' */
    sSub.innerHTML = opt(SP_NESSUNO, "— senza sottocategoria —")
      + (c ? c.subs.map(s => opt(s.s, (M.emoSub(s.s) ? M.emoSub(s.s) + " " : "") + nm("sottocategoria", s.s, c.c), s.s === scelta)).join("") : "")
      + opt(SP_NUOVA, "➕ Nuova sottocategoria…");
    sSub.value = c && scelta && c.subs.some(s => s.s === scelta) ? scelta : SP_NESSUNO;
    mostra(iSub, sSub.value === SP_NUOVA, eSub);
    grp(ora && scelta === ora.s ? ora.g : null);
  }
  function grp(scelta) { grp0(scelta); sg(null, true); }
  /* SOTTOGRUPPO: «nessun sottogruppo» e' sempre la voce di partenza; il primo della lista NON si sceglie da solo.
     Parte da quello attuale solo se categoria, sottocategoria e gruppo sono ancora quelli del prodotto. */
  function sg(scelta, daGruppo) {
    if (!sSg) return;
    const gv = sGrp.value;
    const ok = !senzaCat() && sCat.value !== SP_NUOVA && sSub.value !== SP_NESSUNO && sSub.value !== SP_NUOVA && gv && gv !== SP_NESSUNO && gv !== SP_NUOVA;
    if (!ok) { sSg.innerHTML = opt(SP_NESSUNO, "— nessun sottogruppo —", true); sSg.disabled = true; iSg.hidden = true; return; }
    sSg.disabled = false;
    const lista = M.zoneGruppo(gv);
    const attuale = ora && ora.z && sCat.value === ora.c && sSub.value === ora.s && gv === ora.g ? ora.z : null;
    const vuole = daGruppo ? attuale : scelta;
    sSg.innerHTML = opt(SP_NESSUNO, "— nessun sottogruppo —") + lista.map(z => opt(z, "🔹 " + z)).join("") + opt(SP_NUOVA, "➕ Nuovo sottogruppo…");
    sSg.value = vuole && lista.indexOf(vuole) >= 0 ? vuole : SP_NESSUNO;
    iSg.hidden = sSg.value !== SP_NUOVA;
  }
  function grp0(scelta) {
    if (senzaCat()) { sGrp.innerHTML = opt("", "—", true); mostra(iGrp, false, eGrp); return; }
    const c = sCat.value === SP_NUOVA ? null : nodo(sCat.value);
    /* un gruppo vive dentro una sottocategoria: senza sottocategoria c'e' solo «senza gruppo» */
    if (sSub.value === SP_NESSUNO) { sGrp.innerHTML = opt(SP_NESSUNO, "— senza gruppo —", true); mostra(iGrp, false, eGrp); return; }
    const s = c && sSub.value !== SP_NUOVA ? c.subs.find(y => y.s === sSub.value) : null;
    const gg = s ? s.gruppi : [];
    sGrp.innerHTML = opt(SP_NESSUNO, "— senza gruppo —", scelta == null)
      + gg.map(g => opt(g, (M.emoGrp(g) ? M.emoGrp(g) + " " : "") + nm("gruppo", g), g === scelta)).join("")
      + opt(SP_NUOVA, "➕ Nuovo gruppo…");
    /* nessun gruppo preselezionato: «senza gruppo» resta finche' non lo scegli tu */
    mostra(iGrp, sGrp.value === SP_NUOVA, eGrp);
  }
  sCat.onchange = function () {
    const nuova = sCat.value === SP_NUOVA;
    mostra(iCat, nuova, eCat); sMac.hidden = !nuova;
    subs(nuova || senzaCat() ? null : ora && sCat.value === ora.c ? ora.s : null);
  };
  sSub.onchange = function () { mostra(iSub, sSub.value === SP_NUOVA, eSub); grp(null); };
  sGrp.onchange = function () { mostra(iGrp, sGrp.value === SP_NUOVA, eGrp); sg(null, true); };
  if (sSg) sSg.onchange = function () { mostra(iSg, sSg.value === SP_NUOVA, null); };
  subs(ora ? ora.s : null);
  const pulito = v => String(v == null ? "" : v).replace(/\s+/g, " ").trim();
  return {
    fuoco: () => sCat.focus(),
    leggi: function () {
      if (senzaCat()) return { errore: "scegli la categoria" };
      const nC = sCat.value === SP_NUOVA, nS = sSub.value === SP_NUOVA, nG = sGrp.value === SP_NUOVA;
      /* nessuna sottocategoria = il segnaposto «—», lo stesso che l'app usa per le righe che non ne hanno */
      const c = nC ? pulito(iCat.value) : sCat.value, s = nS ? pulito(iSub.value) : sSub.value === SP_NESSUNO ? SENZA_SUB : sSub.value;
      const g = nG ? pulito(iGrp.value) : sGrp.value === SP_NESSUNO ? null : sGrp.value;
      if (!c || !s || (nG && !g)) return { errore: "scrivi il nome di " + (!c ? "categoria" : !s ? "sottocategoria" : "gruppo") };
      if ([c, s, g].some(v => v && v.length > 120)) return { errore: "al massimo 120 caratteri" };
      if (/^non classificat/i.test(c)) return { errore: "«Non classificato» non è una destinazione" };
      /* le emoji delle voci create ora: solo un'icona, niente lettere o numeri */
      const emo = [];
      for (const [att, el, livello, voce] of [[nC, eCat, "categoria", c], [nS, eSub, "sottocategoria", s], [nG, eGrp, "gruppo", g]]) {
        const v = att ? el.value.trim() : "";
        if (!v) continue;
        if (/[A-Za-z0-9\s]/.test(v) || v.length > 16) return { errore: "l’emoji è solo un’icona, senza lettere o numeri" };
        emo.push({ livello, voce, emoji: v });
      }
      /* il sottogruppo: null = nessuno; se e' nuovo (zNuovo) si crea prima */
      const nZ = !!sSg && !sSg.disabled && sSg.value === SP_NUOVA;
      const z = !sSg || sSg.disabled || sSg.value === SP_NESSUNO ? null : nZ ? pulito(iSg.value) : sSg.value;
      if (nZ && !z) return { errore: "scrivi il nome del sottogruppo" };
      if (z && z.length > 80) return { errore: "il sottogruppo: al massimo 80 caratteri" };
      return { c, s, g, z, zNuovo: nZ, macro: nC ? sMac.value : M.macroDiCat(c), emo };
    },
  };
}
/* Le emoji delle voci create insieme allo spostamento: una richiesta a parte, dopo che il prodotto e' gia' al suo posto. Se fallisce non si
   perde niente (l'icona si puo' aggiungere dopo da Setup): l'errore non ferma lo spostamento. */
function salvaEmojiNuove(lista) {
  if (!lista || !lista.length || window.EMOJI_OK === false) return Promise.resolve();
  return fetch("/api/prezzi_base", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ emoji: lista }) })
    .then(r => r.json().then(j => ({ ok: r.ok && j && j.ok, j })))
    .then(e => { if (e.ok) M.emojiScritte(e.j.scritto); })
    .catch(function () { /* l'icona e' un di piu' */ });
}
function agganciaSposta(K, x, cl, apri) {
  const box = K.inner.querySelector("[data-sp]");
  const btn = K.inner.querySelector("[data-sp-apri]");
  if (!box || !btn || !cl) return;
  const q = s => box.querySelector(s);
  const st = q("[data-sp-st]");
  const zOra = sgOra(x) || null;
  const T = agganciaTendine(box, Object.assign({}, cl.ora, { z: zOra }));
  btn.onclick = function () { box.hidden = !box.hidden; if (!box.hidden) T.fuoco(); };
  q("[data-sp-no]").onclick = function () { box.hidden = true; };
  const coppie = [];
  for (const [f, ds] of Object.entries(x.descForn || {})) for (const d of ds) coppie.push({ descrizione: d, fornitore: f });
  function manda(corpo, fatto, emoji) {
    if (!PUO_BASE) { st.textContent = "sola lettura per il tuo livello"; return; }
    if (!coppie.length) { st.textContent = "⚠ nessuna fattura di questo prodotto nel periodo"; return; }
    box.querySelectorAll("button,select,input").forEach(e => { e.disabled = true; });
    st.textContent = "salvo…";
    fetch("/api/prezzi_base", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classi_man: coppie.map(c => Object.assign({}, c, corpo)) }) })
      .then(function (r) {
        if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
        return r.json().then(function (j) { return { ok: r.ok && j && j.ok, j: j }; });
      }).then(function (e) {
        if (!e.ok) throw new Error((e.j && e.j.errore) || "salvataggio non riuscito");
        M.classiManualiScritte(e.j.scritto);
        return salvaEmojiNuove(emoji).then(function () {
          if (apri) { apri.msg = fatto; apri.msgSel = "[data-sp-msg]"; }
          window.MEDUZA_RENDER_TIENI();
        });
      }).catch(function (err) {
        box.querySelectorAll("button,select,input").forEach(e => { e.disabled = false; });
        st.textContent = "⚠ non salvato: " + (err && err.message ? err.message : "errore");
      });
  }
  const posta = corpo => fetch("/api/prezzi_base", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo) }).then(function (r) {
      if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
      return r.json().then(function (j) { return { ok: r.ok && j && j.ok, j: j }; });
    }).then(function (e) { if (!e.ok) throw new Error((e.j && e.j.errore) || "salvataggio non riuscito"); return e.j; });
  q("[data-sp-ok]").onclick = function () {
    const v = T.leggi();
    if (v.errore) { st.textContent = "⚠ " + v.errore; return; }
    const stessa = v.c === cl.ora.c && v.s === (cl.ora.s || SENZA_SUB) && v.g === cl.ora.g;
    const zNew = v.z || null;
    if (stessa && zNew === zOra) { st.textContent = "è già qui"; return; }
    if (!PUO_BASE) { st.textContent = "sola lettura per il tuo livello"; return; }
    if (!coppie.length) { st.textContent = "⚠ nessuna fattura di questo prodotto nel periodo"; return; }
    /* il sottogruppo si riscrive se cambia nello stesso gruppo; se il gruppo e' un altro, solo se ne ha uno scelto o se ce n'e' uno vecchio da togliere */
    const cambiaSg = v.g != null && (stessa || v.g === cl.ora.g ? zNew !== zOra
      : zNew != null || (M.zoneGruppo(v.g).length > 0 && coppie.some(c => M.zonaManuale(v.g, c.descrizione, c.fornitore))));
    box.querySelectorAll("button,select,input").forEach(e => { e.disabled = true; });
    st.textContent = "salvo…";
    let p = Promise.resolve();
    if (!stessa) p = p.then(() => posta({ classi_man: coppie.map(c => Object.assign({}, c, { categoria: v.c, sottocategoria: v.s, gruppo: v.g, macro: v.macro })) }))
      .then(j => { M.classiManualiScritte(j.scritto); return salvaEmojiNuove(v.emo); });
    if (cambiaSg) p = p
      .then(() => v.zNuovo && M.zoneGruppo(v.g).indexOf(v.z) < 0 ? posta({ zone_voci: [{ gruppo: v.g, azione: "crea", zona: v.z }] }).then(j => { M.zoneVociScritte(j.scritto); }) : null)
      .then(() => posta({ zone: coppie.map(c => ({ gruppo: v.g, descrizione: c.descrizione, fornitore: c.fornitore, zona: zNew })) }))
      .then(j => { M.zonaManualeScritta(j.scritto); });
    p.then(function () {
      if (apri) {
        apri.msg = stessa ? (zNew ? "✓ in «" + zNew + "»" : "✓ tolto dal sottogruppo")
          : "✓ spostato in " + viaTesto(v.c, v.s, v.g) + (zNew ? " › " + zNew : "");
        apri.msgSel = "[data-sp-msg]";
      }
      window.MEDUZA_RENDER_TIENI();
    }).catch(function (err) {
      box.querySelectorAll("button,select,input").forEach(e => { e.disabled = false; });
      st.textContent = "⚠ non salvato: " + (err && err.message ? err.message : "errore");
    });
  };
  const bAuto = q("[data-sp-auto]");
  if (bAuto) bAuto.onclick = function () { manda({ categoria: null }, "✓ tornato nella classificazione automatica"); };
}
/* Il flag «🚩 Segnala» della scheda articolo (D-246): segnalato = nota aperta o risolta; il commento si scrive in «Note articoli». */
function notaBottone(x) {
  const NA = window.MEDUZA_NOTE_ART, n = NA.ha(x), scr = M.puo("promemoria");
  return "<button type='button' class='sa-btn" + (n ? " on" : "") + "' data-na-flag" + (scr || n ? "" : " disabled")
    + " title='" + (n ? "Articolo segnalato: apri le note per commentare, o premi per togliere il flag" : scr ? "Segnala l’articolo e aggiungi commenti nelle Note articoli" : "Sola lettura per il tuo livello") + "'>"
    + (n ? "🚩 Segnalato" + (n.commenti.length ? " (" + n.commenti.length + ")" : "") : "🚩 Segnala") + "</button>"
    + (n ? "<button type='button' class='sa-btn' data-na-apri>↗ Note</button>" : "") + "<span class='p sm' data-na-msg></span>";
}
/* ================================ BUDGET DI SPESA nella scheda del prodotto (D-263, Walter 17/11) ================================
   «In scheda prodotto dare possibilita' di aggiungere budget di spesa, confronto live fra spesa effettuata e budget disponibile, con colori rosso/verde/giallo man mano che
   ci avviciniamo al budget. Possibilita' di mettere budget per ogni sotto-categoria (es. di carne spendere 10k€/mese).»
   Il budget e' un importo AL MESE per il prodotto o per una voce dell'albero (gruppo, sottocategoria, categoria, macro). La barra confronta la spesa DEL PERIODO scelto in alto
   (la stessa che Articoli mostra sulle tessere, `merceoAgg`) con il budget proporzionato ai giorni del periodo. Si vede con i dati contabili, si scrive con «prezzi_base».
   «Live»: salvando, il confronto si ridisegna subito e cambiando il periodo in alto si ricalcola da solo (la scheda resta aperta, D-134). Le regole sono in src/budget_spesa.js. */
const BDG = window.MEDUZA_BUDGET_SPESA;
const bdgLista = () => (Array.isArray(window.BUDGET_SPESA_DB) ? window.BUDGET_SPESA_DB : []);
const bdgOk = () => !!BDG && window.BUDGET_SPESA_OK !== false;
const bdgDi = (liv, voce) => bdgLista().find(b => b.livello === liv && b.voce === BDG.chiaveVoce(liv, voce)) || null;
function bdgSpesaProdotto(R, voce) {
  let spesa = 0;
  for (const c of categorieArticoli(R)) {
    for (const sb of c.subs) for (const g of sb.grps) for (const rf of g.refs)
      if (BDG.chiaveVoce("prodotto", rf.k) === voce) spesa += rf.tot;
  }
  return spesa;
}
/* una barra: etichetta, spesa / disponibile, percentuale, colore. `voce` e' null per un livello senza budget (resta l'invito a scriverlo) */
function bdgRigaHtml(liv, voce, nome, spesa, R, id = "bs-" + liv) {
  const b = bdgDi(liv, voce);
  const c = b ? BDG.confronto(spesa, b.importo, R.gg) : null;
  const colore = c && c.stato ? c.stato : "nd";
  const barra = c && c.stato ? "<div class='bs-bar'><i class='bs-" + c.stato + "' style='width:" + Math.min(100, Math.max(2, c.quota * 100)).toFixed(1) + "%'></i>"
    + "<b class='bs-sg' style='left:" + (BDG.SOGLIA_GIALLO * 100) + "%' title='Dal " + Math.round(BDG.SOGLIA_GIALLO * 100) + "% si diventa gialli'></b></div>" : "";
  const dettaglio = !b ? "<span class='fl'>nessun budget</span>"
    : !c.stato ? "<span class='fl'>" + esc(c.motivo) + "</span>"
    : "<b>" + esc(eur(c.spesa, 0)) + "</b> di " + esc(eur(c.disp, 0)) + " <span class='bs-pct bs-t-" + c.stato + "'>" + num(c.pct, 0) + "%</span> · "
      + (c.resta >= 0 ? "restano <b>" + esc(eur(c.resta, 0)) + "</b>" : "sforato di <b>" + esc(eur(-c.resta, 0)) + "</b>");
  return "<div class='bs-r bs-st-" + colore + "'><div class='bs-h'><span class='bs-n'>" + esc(BDG.NOME_LIVELLO[liv]) + " <b>" + esc(nome) + "</b></span>"
    + "<span class='bs-d'>" + dettaglio + "</span></div>" + barra
    + (b && c.stato ? "<div class='p sm bs-sub'>Budget " + esc(eur(b.importo, 0)) + " al mese · nel periodo (" + num(R.gg, 0) + " giorni) " + esc(eur(c.disp, 0)) + " · <span class='bs-t-" + c.stato + "'>" + esc(BDG.NOME_STATO[c.stato]) + "</span></div>" : "")
    + (PUO_BASE ? "<div class='bs-e'><label class='fl' for='" + id + "-i'>Budget al mese (€)</label><input type='text' inputmode='decimal' id='" + id + "-i' data-bs-i='" + liv + "' value='" + escA(b ? String(b.importo).replace(".", ",") : "") + "' placeholder='es. 10000' maxlength='12'>"
      + "<button type='button' class='sa-btn' data-bs-ok='" + liv + "'>Salva</button>" + (b ? "<button type='button' class='sa-btn' data-bs-no='" + liv + "' title='Toglie il budget di questa voce'>Togli</button>" : "")
      + "<span class='p sm' data-bs-st='" + liv + "'></span></div>" : "")
    + "</div>";
}
let bdgId = 0;
function budgetAlbero(liv, voce, nome, spesa, R) {
  const b = voce && bdgOk() && M.VEDE_TOT ? bdgDi(liv, voce) : null;
  if (!voce || !bdgOk() || !M.VEDE_TOT || (!b && (!PUO_BASE || liv === "gruppo"))) return { pillola: "", editor: "" };
  const id = "bs-albero-" + (++bdgId), stato = b && BDG.confronto(spesa, b.importo, R.gg).stato;
  return {
    pillola: "<button type='button' class='pill bs bs-albero-pill" + (stato ? " bs-pill-" + stato : "") + "' data-bs-apri='" + id
      + "' aria-expanded='false' aria-controls='" + id + "' aria-label='Budget: " + escA(nome) + "'>" + (b ? "Budget · " + esc(eur(b.importo, 2)) + "/mese" : "+ Budget") + "</button>",
    editor: "<div class='bs bs-albero-card' id='" + id + "' data-bs-liv='" + liv + "' data-bs-voce='" + escA(voce)
      + "' data-bs-nome='" + escA(nome) + "' data-bs-spesa='" + (Number(spesa) || 0) + "' data-bs-gg='" + (Number(R.gg) || 0) + "' hidden></div>",
  };
}
function agganciaBudgetAlbero(card) {
  card.addEventListener("click", e => {
    const pulsante = e.target.closest("[data-bs-apri]");
    const box = pulsante ? document.getElementById(pulsante.dataset.bsApri) : e.target.closest(".bs-albero-card");
    if (!box || (!pulsante && !e.target.closest("[data-bs-chiudi]"))) return;
    e.preventDefault();
    const btn = pulsante || box.previousElementSibling.querySelector("[data-bs-apri]");
    const apri = box.hidden;
    if (apri && !box.dataset.bsPronto) {
      const { bsLiv, bsVoce, bsNome, bsSpesa, bsGg } = box.dataset;
      box.innerHTML = "<button type='button' class='sa-btn' data-bs-chiudi>Chiudi budget</button>"
        + bdgRigaHtml(bsLiv, bsVoce, bsNome, Number(bsSpesa), { gg: Number(bsGg) }, box.id);
      box.dataset.bsPronto = "1";
      agganciaEditorBudget(box, bsLiv, bsVoce, () => {
        window.MEDUZA_RENDER_TIENI();
        const stesso = [...document.querySelectorAll(".bs-albero-card")].find(el => el.dataset.bsLiv === bsLiv && el.dataset.bsVoce === bsVoce);
        stesso?.previousElementSibling.querySelector("[data-bs-apri]")?.focus({ preventScroll: true });
      });
    }
    if (apri) box.parentElement.open = true;
    box.hidden = !apri;
    btn.setAttribute("aria-expanded", String(apri));
    (apri ? (box.querySelector("input") || box.querySelector("[data-bs-chiudi]")) : btn)?.focus();
  });
}
/* la categoria unica di una macro e' sempre aperta (il suo riquadro e' nascosto, v. .lv-uno): se un filtro la chiude, si riapre */
document.addEventListener("toggle", e => { const d = e.target; if (d && d.classList && d.classList.contains("lv-uno") && !d.open) d.open = true; }, true);
/* Le micro sezioni della scheda (benchmark, budget, scarto, sottoprodotti): chiuse, con solo il titolo e il dato; un clic le apre.
   Aperta o chiusa si ricorda anche quando la scheda si ridisegna. */
const mcAperto = k => !!(window.MEDUZA_MC && window.MEDUZA_MC[k]);
function bdgBlocco(x) {
  if (!bdgOk() || !M.VEDE_TOT) return "";
  const R = M.range(0), voce = BDG.chiaveVoce("prodotto", x.nome), spesa = bdgSpesaProdotto(R, voce);
  const b = bdgDi("prodotto", voce), stato = b && BDG.confronto(spesa, b.importo, R.gg).stato;
  return "<details class='sa-mc bs' data-mc='bdg' data-bs" + (mcAperto("bdg") ? " open" : "") + (stato ? " data-bs-stato='" + stato + "'" : "") + "><summary><span class='sa-kl'><span>Budget di spesa</span></span>" + (stato ? " <span class='pill bs-pill-" + stato + "'>" + esc(BDG.NOME_STATO[stato]) + "</span>" : "") + "</summary><div class='sa-mc-body'>"
    + "<div class='sm' data-bs-msg></div>" + bdgRigaHtml("prodotto", voce, x.nome, spesa, R) + "</div></details>";
}
function agganciaBudget(K, x, aperta) {
  agganciaEditorBudget(K.inner.querySelector("[data-bs]"), "prodotto", x.nome, importo => {
    aperta.msg = importo == null ? "✓ budget tolto" : "✓ budget salvato"; aperta.msgSel = "[data-bs-msg]";
    window.MEDUZA_RENDER_TIENI();
  });
}
function agganciaEditorBudget(box, livello, voce, fatto) {
  if (!box || !PUO_BASE) return;
  const scrivi = (liv, importo) => {
    const st = box.querySelector("[data-bs-st='" + liv + "']");
    box.querySelectorAll("button,input").forEach(e => { e.disabled = true; });
    if (st) st.textContent = "salvo…";
    fetch("/api/budget_spesa", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ azione: "budget", livello, voce, importo }) })
      .then(r => { if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); } return r.json().then(j => ({ ok: r.ok && j && j.ok, j })); })
      .then(e => {
        if (!e.ok) throw new Error((e.j && e.j.errore) || "salvataggio non riuscito");
        window.BUDGET_SPESA_DB = e.j.budget || [];
        fatto(importo);
      })
      .catch(err => { box.querySelectorAll("button,input").forEach(e => { e.disabled = false; }); if (st) st.textContent = "⚠ non salvato: " + (err && err.message ? err.message : "errore"); });
  };
  const leggi = liv => { const i = box.querySelector("[data-bs-i='" + liv + "']"); const t = String(i ? i.value : "").trim().replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."); return t === "" ? NaN : Number(t); };
  box.addEventListener("click", e => {
    const ok = e.target.closest && e.target.closest("[data-bs-ok]"), no = e.target.closest && e.target.closest("[data-bs-no]");
    if (ok) {
      const liv = ok.dataset.bsOk, v = leggi(liv), st = box.querySelector("[data-bs-st='" + liv + "']");
      if (!(v > 0)) { if (st) st.textContent = "⚠ scrivi un importo maggiore di zero (o premi Togli)"; return; }
      scrivi(liv, v);
    } else if (no) scrivi(no.dataset.bsNo, null);
  });
  box.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.dataset && e.target.dataset.bsI) { e.preventDefault(); const b = box.querySelector("[data-bs-ok='" + e.target.dataset.bsI + "']"); if (b) b.click(); } });
}

/* D-315: gli omaggi non sono fatture né prezzi pagati. Solo quantità ricevuta e media li includono. */
const omaggiTutti = () => window.OMAGGI_ARTICOLO_DB || [];
const chiaveOmaggio = (d, f) => JSON.stringify([d, f]);
const unitaOmaggio = u => u && u !== M.UM_ND && u !== "FATTURA";
function omaggiScheda(x, R) {
  const coppie = Object.entries(x.descForn || {}).flatMap(([f, ds]) => ds.map(d => ({ d, f })));
  const chiavi = new Set(coppie.map(c => chiaveOmaggio(c.d, c.f)));
  const tutti = omaggiTutti().filter(o => chiavi.has(chiaveOmaggio(o.descrizione, o.fornitore)));
  const periodo = tutti.filter(o => o.data >= R.from && o.data <= R.to);
  const qOmaggi = new Map(), qFatture = new Map();
  for (const o of periodo) qOmaggi.set(o.unita, (qOmaggi.get(o.unita) || 0) + o.quantita);
  const perCoppia = new Map(coppie.map(c => [chiaveOmaggio(c.d, c.f), c]));
  for (const r of x.rr || []) {
    const u = M.umNorm(r.unita);
    qFatture.set(u, (qFatture.get(u) || 0) + (r.qty || 0));
    const c = perCoppia.get(chiaveOmaggio(r.descrizione || r.prodotto, r.fornitore));
    if (c && unitaOmaggio(u)) (c.unita ||= new Set()).add(u);
  }
  const media = u => {
    const p = (x.prezzi || []).find(b => b.unita === u), q = qOmaggi.get(u) || 0;
    return q ? (p?.tot || 0) / ((p?.qty || 0) + q) : p?.medio ?? null;
  };
  return { coppie, tutti, periodo, qOmaggi, qFatture, media };
}
const unitaDellaCoppia = c => [...new Set([...(c.unita || []), "KG", "LT", "PZ"])];
function omaggiHtml(O, um) {
  const disponibile = Array.isArray(window.OMAGGI_ARTICOLO_DB);
  if (!disponibile && !PUO_BASE) return "";
  if (!O.coppie.length) return "";
  const primo = O.coppie[0];
  const opts = c => unitaDellaCoppia(c).map(u => "<option" + (u === um && (!c.unita?.size || c.unita.has(u)) ? " selected" : "") + ">" + esc(u) + "</option>").join("");
  const oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  const qtxt = q => Number(q).toLocaleString("it-IT", { maximumFractionDigits: 4 });
  return "<details class='sa-mc' data-mc='omaggi'" + (mcAperto("omaggi") ? " open" : "") + "><summary><span class='sa-kl'>Omaggi ricevuti</span>"
    + (O.periodo.length ? " <span class='pill'>" + O.periodo.length + " nel periodo</span>" : "") + "</summary><div class='sa-mc-body'>"
    + "<p class='sd'>Gli omaggi valgono 0 €: aumentano la quantità ricevuta e incidono sulla media della stessa unità di misura. Non modificano fatture, ultimo prezzo o benchmark.</p>"
    + (!disponibile ? "<p class='sd'>Omaggi non disponibili: verifica che il database sia aggiornato.</p>" : "")
    + [...O.qOmaggi].filter(([u]) => u !== um).map(([u, q]) => "<p class='sd'>" + esc(qtxt(q) + " " + u) + " in omaggio · prezzo medio: <b>" + esc(eur(O.media(u), 2) + "/" + u) + "</b></p>").join("")
    + (O.tutti.length ? "<ul class='sa-omaggi-lista'>" + O.tutti.map(o => "<li>" + esc(dIT(o.data) + " · " + qtxt(o.quantita) + " " + o.unita + " · 0 € · " + o.fornitore)
      + (O.periodo.includes(o) ? "" : " <span class='fl'>(fuori periodo)</span>")
      + (PUO_BASE ? " <button class='sa-btn' type='button' data-omaggio-togli='" + o.id + "' aria-label='Togli omaggio del " + escA(dIT(o.data)) + "'>Togli</button>" : "") + "</li>").join("") + "</ul>" : disponibile ? "<p class='sd'>Nessun omaggio registrato.</p>" : "")
    + (PUO_BASE && disponibile ? "<button class='sa-btn' type='button' data-omaggio-apri>+ Aggiungi omaggio</button>"
      + "<form data-omaggio-form hidden><div class='sa-omaggio-campi'>"
      + "<label>Articolo e fornitore<select name='coppia'>" + O.coppie.map((c, i) => "<option value='" + i + "'>" + esc(c.d + " · " + c.f) + "</option>").join("") + "</select></label>"
      + "<label>Data di ricezione<input type='date' name='data' value='" + oggi + "' max='" + oggi + "' required></label>"
      + "<label>Quantità<input type='text' name='quantita' inputmode='decimal' placeholder='es. 10' required></label>"
      + "<label>Unità<select name='unita'>" + opts(primo) + "</select></label></div>"
      + "<button class='sa-btn on' type='submit'>Salva omaggio a 0 €</button> <button class='sa-btn' type='button' data-omaggio-annulla>Annulla</button></form>" : "")
    + "<div class='sd' data-omaggio-msg role='status'></div></div></details>";
}
function agganciaOmaggi(K, O, aperta) {
  const box = K.inner.querySelector("[data-mc='omaggi']");
  if (!box || !PUO_BASE) return;
  const form = box.querySelector("[data-omaggio-form]"), st = box.querySelector("[data-omaggio-msg]");
  const apri = box.querySelector("[data-omaggio-apri]");
  const campo = k => form.elements.namedItem(k);
  async function scrivi(c) {
    if (box.hasAttribute("aria-busy")) return;
    box.setAttribute("aria-busy", "true");
    box.querySelectorAll("button").forEach(b => { b.disabled = true; });
    st.textContent = "Salvataggio…";
    try {
      const r = await fetch("/api/omaggi_articolo", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(c) });
      if (r.status === 401) { location.href = "/"; return; }
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j.errore || "Salvataggio non riuscito");
      window.OMAGGI_ARTICOLO_DB = j.omaggio ? [j.omaggio, ...omaggiTutti()].sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id)
        : omaggiTutti().filter(o => o.id !== j.tolto);
      (window.MEDUZA_MC ||= {}).omaggi = true;
      aperta.msg = j.omaggio ? "Omaggio registrato" : "Omaggio tolto";
      aperta.msgSel = "[data-omaggio-msg]";
      window.MEDUZA_RENDER_TIENI();
    } catch (e) { st.textContent = e.message || "Salvataggio non riuscito"; }
    finally { box.removeAttribute("aria-busy"); box.querySelectorAll("button").forEach(b => { b.disabled = false; }); }
  }
  if (form) {
    apri.onclick = () => { form.hidden = false; apri.hidden = true; st.textContent = ""; campo("quantita").focus(); };
    form.querySelector("[data-omaggio-annulla]").onclick = () => { form.reset(); form.hidden = true; apri.hidden = false; st.textContent = ""; apri.focus(); };
    campo("coppia").onchange = () => {
      const u = campo("unita");
      u.replaceChildren(...unitaDellaCoppia(O.coppie[campo("coppia").value]).map(v => new Option(v, v)));
    };
    form.onsubmit = e => {
      e.preventDefault();
      const c = O.coppie[campo("coppia").value], q = campo("quantita").value.trim();
      if (!/^\d+(?:[,.]\d{1,4})?$/.test(q) || !(Number(q.replace(",", ".")) > 0)) { st.textContent = "Indica una quantità positiva, con al massimo quattro decimali."; return; }
      scrivi({ azione: "crea", descrizione: c.d, fornitore: c.f, data: campo("data").value, unita: campo("unita").value, quantita: Number(q.replace(",", ".")) });
    };
  }
  box.querySelectorAll("[data-omaggio-togli]").forEach(b => { b.onclick = () => {
    if (window.confirm("Togliere questo omaggio dal calcolo di quantità e prezzo medio?")) scrivi({ azione: "togli", id: Number(b.dataset.omaggioTogli) });
  }; });
}

function schedaArticolo(x, K, fermo) {
  if (!categoriaVisibile(x.cat, x.macro)) { K.chiudi(); _aperta = null; return; }
  /* il budget si ricorda aperto solo mentre la stessa scheda si ridisegna (fermo): aprendo un altro prodotto parte sempre chiuso (Walter, 28/11) */
  if (!fermo && window.MEDUZA_MC) { window.MEDUZA_MC.bdg = false; window.MEDUZA_MC.bn = false; window.MEDUZA_MC.omaggi = false; }
  const PV = window.MEDUZA_PREVENTIVI && window.MEDUZA_PREVENTIVI.puo() ? window.MEDUZA_PREVENTIVI : null;
  const RP = window.MEDUZA_REPARTI && window.MEDUZA_REPARTI.puo() ? window.MEDUZA_REPARTI : null;
  const NA = window.MEDUZA_NOTE_ART && window.MEDUZA_NOTE_ART.puo() ? window.MEDUZA_NOTE_ART : null;
  const forn = x.fornitori && x.fornitori.length ? x.fornitori.join(", ") : "n/d";
  const forn0 = x.fornitori && x.fornitori.length ? x.fornitori[0] : "";
  const um0   = x.unita || "";
  /* Netto di note di credito e resi: se la quantita' torna a zero, i centesimi che restano sono solo l'arrotondamento
     tra fattura e nota di credito (121,70 − 121,69), non una spesa: si mostra 0,00 e si spiega. */
  const nettoZero = !!x.ncN && Math.abs(x.qty) < 0.0005;
  const resid = nettoZero && Math.abs(x.tot) < 0.05 ? x.tot : 0;
  const totMostra = resid ? 0 : x.tot;
  const totStr = totMostra.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "\u00a0\u20ac";
  /* Quantita' con i decimali che servono: con un solo decimale 0,04 KG diventava \u00ab0,0 KG\u00bb. Se note di credito
     e resi hanno quasi azzerato l'acquisto lo si dice: il netto e' giusto, ma letto da solo sembra un errore. */
  const qf = v => v.toLocaleString("it-IT", { minimumFractionDigits: 1, maximumFractionDigits: 2 });
  const e2 = v => v.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "\u00a0\u20ac";
  const qtyStr = qf(nettoZero ? 0 : x.qty) + (um0 ? "\u00a0" + um0 : "");
  /* Le note di credito e i resi hanno una SEZIONE LORO, come l'elenco delle fatture (`noteCreditoArticolo`): qui resta il riepilogo. */
  /* Walter, 28/11: la frase «Al netto di N note di credito o resi (…). Prima dei resi: …» non c'e' piu' in nessuna scheda (le note stanno nella loro sezione).
     Resta solo l'avviso quando l'acquisto e' stato stornato per intero, perche' spiega i numeri a zero. */
  const ncTxt = x.ncN && (nettoZero || resid) ? "<div class='sd' style='margin:2px 0 6px'>"
    + (nettoZero ? "<b>Nel periodo l’acquisto è stato stornato per intero: quantità e spesa nette sono zero.</b>" : "")
    + (resid ? " I " + esc(e2(Math.abs(resid))) + " di differenza sono l’arrotondamento tra fattura e nota di credito, non spesa." : "")
    + "</div>" : "";

  /* Prezzi pagati nel periodo (D-065), sull'unita' con la spesa piu' alta e con i filtri
     delle serie del notturno (resi, omaggi e righe senza quantita' fuori). */
  const PX = x.prezzi || [];
  const px = PX[0] || null;
  const R = M.range(0), O = omaggiScheda(x, x._ampio || R);
  const umMedia = px?.unita || (O.qOmaggi.has(M.umNorm(um0)) ? M.umNorm(um0) : O.qOmaggi.keys().next().value || M.umNorm(um0));
  const omaggiInMedia = O.qOmaggi.get(umMedia) || 0;
  const qtyConOmaggi = new Map(O.qFatture);
  for (const [u, q] of O.qOmaggi) qtyConOmaggi.set(u, (qtyConOmaggi.get(u) || 0) + q);
  /* Storico prezzi (D-066): le STESSE righe dei quattro prezzi, quindi il periodo scelto,
     la stessa unita' e tutti i fornitori della referenza. Prima leggeva tutta la storia da
     D.acquisti, del solo primo fornitore e con le note di credito dentro: il grafico non
     seguiva il periodo e i suoi estremi non erano il massimo e il minimo della scheda. */
  /* Il prezzo conta a DUE decimali (richiesta del cliente, 31/10): 3,5499 e 3,5512 sono lo stesso prezzo, sulla stessa altezza.
     La serie del grafico si arrotonda qui, una volta, cosi' punti, gradini, estremi del giorno e variazioni parlano la lingua dell'asse. */
  const serie = px ? M.prezziPerGiorno(px.righe || []).map(s => Object.assign({}, s, { p: M.r2(s.p), lo: M.r2(s.lo), hi: M.r2(s.hi) })) : [];
  const stessoPx = (a, b) => Math.round(a * 100) === Math.round(b * 100);
  /* prezzo unitario medio (spesa / quantita' netta) e peso del prodotto sulla sua macrocategoria nel periodo (richiesta del cliente, 28/10) */
  const prezzoMedio = O.periodo.length ? O.media(umMedia) : !nettoZero && x.qty > 0 && x.tot > 0 ? x.tot / x.qty : null;
  /* l'indice articoli porta la categoria in `cat` (non `categoria`); per «Non classificato» la quota non serve */
  const macroX = M.macroDiCat(x.cat != null ? x.cat : x.categoria);
  let quotaMacro = null;
  if (macroX !== M.MACRO_NC) try {
    const totM = categorieArticoli(R).filter(c => c.macro === macroX).reduce((t, c) => t + c.tot, 0);
    if (totM > 0 && x.tot > 0) quotaMacro = x.tot / totM * 100;
  } catch (e) { /* senza la macro non si mostra la quota */ }

  /* Benchmark e promemoria strutturato */
  const B = window._MEDUZA_BASE;
  const baseK    = x.nome + "|" + forn0 + "|" + um0;
  let   baseVal  = B ? B.get(baseK)    : "";
  /* D-114: l'articolo e' passato in KG col peso della descrizione. Il benchmark scritto prima nell'unita'
     della fattura (€/PZ) vale ancora, diviso per il peso: nel campo si vede in €/KG, e salvato diventa
     quello in KG. I promemoria restano dove sono (`notaK`): una nota non cambia con l'unita'. */
  const cu = px && M.convUnica ? M.convUnica((px.righe || []).filter(r => r.fornitore === forn0)) : null;
  let baseDa = null;
  if (B && !baseVal && cu) {
    const kDa = [cu.grezza, cu.da].map(u => x.nome + "|" + forn0 + "|" + u).find(k => B.get(k));
    const vDa = kDa ? B.get(kDa) : "";
    const nDa = vDa ? parseFloat(vDa.replace(",", ".")) : 0;
    if (nDa > 0) {
      baseVal = String(M.r2(nDa / cu.kg)).replace(".", ",");
      baseDa = { v: vDa, u: cu.da, k: kDa };
    }
  }
  const notaK    = cu && B && !B.getNota(baseK).length && B.getNota(x.nome + "|" + forn0 + "|" + cu.grezza).length
    ? x.nome + "|" + forn0 + "|" + cu.grezza : baseK;
  const notaArr  = B ? B.getNota(notaK): [];
  const baseNum  = baseVal ? parseFloat(baseVal.replace(",", ".")) : null;
  /* I quattro prezzi (D-065) stanno su `px`, calcolato sopra. Il vecchio "prezzo medio"
     era spesa ÷ quantita' su TUTTE le righe: con righe in KG e in PZ divideva per chili
     piu' pezzi. Qui le altre unita' si dichiarano, non si mescolano.
     BENCHMARK AUTOMATICO (D-098, prima solo frutta e verdura): il prezzo piu' basso pagato negli
     ultimi 12 mesi (D-142) per lo stesso prodotto fra tutti i fornitori — micro-categoria e zona per il cibo a
     peso o a volume, stesso articolo per il resto (`serieBench` in app.js). Sta nel campo come
     proposta e i prezzi ci si confrontano; non si salva in prezzi_base: e' un calcolo del periodo,
     non una scelta del cliente. Quello scritto a mano vince. Senza unita' niente benchmark: il
     minimo potrebbe essere un prezzo al pezzo contro dei chili. */
  const auto = px && px.unita !== M.UM_ND && M.benchDi ? M.benchDi(px.righe || [], R, true) : null;
  const piuForn = x.fornitori && x.fornitori.length > 1;
  const umPx = px ? (px.unita === "FATTURA" ? "" : "/" + (px.unita === M.UM_ND ? "UM n.d." : esc(px.unita))) : "";
  /* il benchmark e' scritto nell'unita' della referenza: vale sui prezzi solo se e' quella dei prezzi */
  const baseGraf = baseNum > 0 && px && M.umNorm(um0) === px.unita ? baseNum : null;
  /* quello con cui si confrontano i quattro prezzi: il tuo, o l'automatico se non ne hai scritto uno */
  const baseRif = baseGraf || (baseNum > 0 ? null : auto ? auto.p : null);
  const autoInp = auto && !(baseNum > 0) && M.umNorm(um0) === px.unita ? auto : null;
  const inpId2   = "rpan-" + baseK.replace(/[^a-zA-Z0-9]/g, "_").slice(0, 80);
  /* D-133: lo scarto sul benchmark e' una pastiglia accanto all'etichetta del prezzo; il riferimento
     e' la striscia del benchmark subito sotto, col tratteggio del grafico. Prima «+15,1% sul
     benchmark» era scritto quattro volte, e massimo e minimo una seconda volta sopra il grafico. */
  const scarto = p => {
    if (!baseRif) return "";
    if (stessoPx(p, baseRif)) return "<span class='sa-dl fl'>= benchmark</span>";
    const d = (p - baseRif) / baseRif * 100;
    return "<span class='sa-dl " + (d > 0 ? "dn" : "up") + "' title='Sul benchmark di "
      + esc(M.nfmt(baseRif, 2, 2)) + " €" + umPx + "'>" + (d > 0 ? "+" : "−") + num(Math.abs(d), 1) + "%</span>";
  };
  const quando = q => esc(dIT(q.d)) + (piuForn ? " · " + esc(q.f) : "");
  const tessera = (pt, et, p, sotto, cls, flip) => {
    const fronte = "<div class='sa-kl'><span>" + et + "</span>" + scarto(p) + "</div>"
      + "<div class='sa-kv'>" + esc(M.nfmt(p, 2, 2)) + "<small> €" + umPx + "</small></div>"
      + "<div class='sa-ks'>" + sotto + "</div>";
    /* UN RIQUADRO CHE SI GIRA (Walter, 28/11): il benchmark sta dietro «Ultimo»; un clic sul riquadro lo gira, «‹ Ultimo» lo rigira. Le due facce stanno
       nella stessa cella: il riquadro e' alto quanto la piu' alta. I segnaposto li riempie il disegno della scheda, dopo che il benchmark e' stato calcolato. */
    if (!flip) return "<div class='sa-k" + (cls || "") + "'" + (pt ? " data-sa-pt='" + pt + "'" : "") + ">" + fronte + "</div>";
    return "<div class='sa-k sa-flip" + (cls || "") + "'" + (pt ? " data-sa-pt='" + pt + "'" : "") + " data-flip" + (mcAperto("bn") ? " data-giro='1'" : "") + "><div class='sa-flip-in'>"
      + "<div class='sa-f sa-f-fr' role='button' tabindex='0' data-flip-vai aria-label='Mostra il benchmark' title='Clic: il benchmark'>" + fronte + "<!--BNH--></div>"
      + "<div class='sa-f sa-f-bk'><!--BNB--></div></div></div>";
  };
  const nR = n => num(n) + (n === 1 ? " riga" : " righe");
  /* prezzo sempre uguale: un riquadro solo, quattro uguali sarebbero rumore */
  const piatto = px && !omaggiInMedia && stessoPx(px.max.p, px.min.p);
  const pxHtml = !px ? "<div class='sa-nota'>Nel periodo nessuna riga con un prezzo per unità.</div>"
    : "<div class='sa-px'>"
      + (piatto ? tessera("ult", "Prezzo pagato", px.ult.p, "sempre lo stesso · " + nR(px.n), " sa-ult sa-k-w", true)
        : tessera("ult", "Ultimo", px.ult.p, quando(px.ult), " sa-ult", true)
          + tessera("", "Medio", O.media(px.unita), "su " + nR(px.n) + (omaggiInMedia ? " + " + esc(qf(omaggiInMedia)) + " " + esc(px.unita) + " in omaggio" : ""))
          + tessera("min", "Minimo", px.min.p, quando(px.min))
          + tessera("max", "Massimo", px.max.p, quando(px.max)))
      + "<!--SC--></div>"
      + (PX.length > 1 ? "<div class='sa-nota'>Fuori dal confronto, in un’altra unità: " + PX.slice(1).map(b => nR(b.n) + " in "
          + (b.unita === M.UM_ND ? "UM n.d." : esc(b.unita))).join(", ") + ".</div>" : "");
  /* Il benchmark (D-098): il valore, e da dove viene l'automatico. La riga del minimo si apre con un
     clic: e' un altro articolo (spesso di un altro fornitore), la sua scheda si apre al posto di questa. */
  const nF = n => num(n) + (n === 1 ? " fornitore" : " fornitori");
  const N = v => String(v == null ? "" : v).toUpperCase();
  const minQui = auto && px && ((px.righe || []).indexOf(auto.r) >= 0
    || (N(auto.r && auto.r.prodotto) === N(x.nome) && (x.fornitori || []).indexOf(auto.f) >= 0));
  const fra = !auto ? "" : auto.gruppo ? "fra " + nF(auto.nForn) + " in «" + esc(auto.nome) + "»"
    : "per questo articolo" + (auto.nForn > 1 ? " fra " + nF(auto.nForn) : "");
  const bnSrc = !auto ? "" : (auto.scelto ? "Benchmark scelto a mano" + (auto.gruppo ? " in «" + esc(auto.nome) + "»" : "") + ", suo minimo 12 mesi"
    : "Minimo 12 mesi " + fra) +(baseNum > 0 ? " <b>" + esc(M.nfmt(auto.p, 2, 2)) + " €" + umPx + "</b>" : "") + ": "
    + (minQui ? "questo articolo, " + esc(dIT(auto.d))
      : "<button type='button' class='sa-link' data-sa-min title='Apri la scheda di questo articolo'>"
        + esc(auto.desc) + " · " + esc(auto.f) + " · " + esc(dIT(auto.d))
        + (auto.conv ? " · " + esc(M.convTxt(auto.conv.kg, auto.conv.a)) + " per " + esc(auto.conv.da) : "") + " ↗</button>");
  /* IL RETRO DEL RIQUADRO (Walter, 28/11: «asciuga la descrizione e riordinala»): da dove viene il valore in una riga corta, il prodotto che lo fa in un'altra
     (una riga sola, troncata, con il testo intero al passaggio del mouse), e lo scarto fra automatico e scritto a mano solo quando c'e'. */
  const bnMeta = !auto ? "" : auto.scelto ? "Scelto a mano" + (auto.gruppo ? " · «" + esc(auto.nome) + "»" : "")
    : "Minimo 12 mesi" + (auto.gruppo ? " · " + nF(auto.nForn) + " · «" + esc(auto.nome) + "»" : auto.nForn > 1 ? " · " + nF(auto.nForn) : "");
  const bnProd = !auto ? "" : minQui ? "<span class='sa-bn-pr' title='Il prezzo più basso è di questo articolo'>Questo articolo · " + esc(dIT(auto.d)) + "</span>"
    : "<button type='button' class='sa-bn-pr sa-link' data-sa-min title='" + escA(auto.desc + " · " + auto.f + " · " + dIT(auto.d)
      + (auto.conv ? " · " + M.convTxt(auto.conv.kg, auto.conv.a) + " per " + auto.conv.da : "") + " — apri la scheda") + "'><span>" + esc(auto.desc) + "</span><em>" + esc(auto.f) + " · " + esc(dIT(auto.d)) + "</em> ↗</button>";
  /* LO SCARTO E IL PREZZO REALE (Walter, 09/11: «nell'anagrafica del prodotto la sua % di scarto e il relativo prezzo reale d'acquisto al netto dello
     scarto»). Lo scarto lo scrive chi compone la distinta nel Food cost e qui si legge, per ogni descrizione + fornitore dell'articolo che ne ha uno:
     la % e il prezzo dell'ultima fattura portato al netto (10 €/kg con il 10% di scarto = 11,00 €/kg utilizzabili, la formula delle distinte).
     Il prezzo e' quello dell'unita' dei prezzi qui sopra (`px.unita`): senza prezzi nel periodo si dice solo la %. */
  const scartiHtml = (() => {
    const voci = [];
    for (const [f, ds] of Object.entries(x.descForn || {})) for (const d of ds) {
      const s = M.scartoProdotto(d, f);
      if (s != null) voci.push({ d, f, s });
    }
    if (!voci.length) return "";
    return "<div class='sa-k sa-scarto'><div class='sa-kl'><span>Scarto</span></div><div class='sa-mc-body'>" + voci.map(v => {
      const reale = px ? M.prezzoNettoScarto(px.ult.p, v.s) : null;
      const FCm = window.MEDUZA_FOODCOST, mod = !!(FCm && FCm.puo()) && window.SCARTO_OK !== false;
      return "<div class='sa-scarto-r' data-sc-r data-sc-d='" + esc(v.d) + "' data-sc-f='" + esc(v.f) + "' data-sc-p='" + (px ? px.ult.p : "") + "' data-sc-u='" + esc(umPx) + "'>"
        + "<span class='sa-sc-in'><input type='text' inputmode='decimal' data-sc-i value='" + esc(String(v.s).replace(".", ",")) + "'"
        + (mod ? "" : " readonly title='Sola lettura per il tuo livello'") + "><i>%</i></span>"
        + (px ? " · prezzo netto <b data-sc-n>" + (reale != null ? esc(M.nfmt(reale, 2, 2)) + " €" + umPx : "—") + "</b>" : "")
        + (voci.length > 1 || (x.fornitori && x.fornitori.length > 1) ? " <span class='fl'>· " + esc(v.d) + " · " + esc(v.f) + "</span>" : "")
        + " <span class='fl' data-sc-st></span></div>";
    }).join("") + "</div></div>";
  })();
  /* I SOTTOPRODOTTI (Walter, 10/11, D-232): una pistola o una mezzena si compra intera e si divide in tagli scelti dalla persona (60% lombata,
     40% polpa, picanha…). Il blocco compare per i prodotti il cui nome dice «pistola» o «mezzena», qualunque sia la loro sottocategoria. I nomi sono liberi;
     la resa e' la percentuale del peso dell'intero; il coefficiente (facoltativo, 1 = a peso) sposta il costo verso i tagli piu' pregiati. */
  const sptRiga = (t) => "<div class='sa-spt-r' data-spt-r><input type='text' data-spt-n maxlength='60' placeholder='Nome (es. polpa)' value='" + esc(t ? t.nome : "") + "'" + RO_BASE + ">"
    + "<span class='sa-spt-f'><input type='text' inputmode='decimal' data-spt-p placeholder='%' value='" + esc(t ? String(t.resa).replace(".", ",") : "") + "'" + RO_BASE + "><i>%</i></span>"
    + "<span class='sa-spt-f' title='Coefficiente di valore: 1 = costa a peso, 2 = al kg vale il doppio'><i>×</i><input type='text' inputmode='decimal' data-spt-v placeholder='1' value='"
    + esc(t && t.valore !== 1 ? String(t.valore).replace(".", ",") : "") + "'" + RO_BASE + "></span>"
    + "<span class='fl sa-spt-c' data-spt-c></span>"
    + (PUO_BASE ? "<button type='button' class='sa-link' data-spt-del title='Togli questo sottoprodotto'>✕</button>" : "") + "</div>";
  const sottoHtml = (() => {
    if (!M.sottoprodottiAmmessi) return "";
    const voci = [];
    for (const [f, ds] of Object.entries(x.descForn || {})) for (const d of ds) if (M.sottoprodottiAmmessi(d)) voci.push({ d, f });
    if (!voci.length) return "";
    const spOk = window.SOTTOPRODOTTI_OK !== false;
    return "<details class='sa-mc sa-spt' data-mc='spt'" + (mcAperto("spt") ? " open" : "") + "><summary><span class='sa-kl'><span>Sottoprodotti</span></span></summary><div class='sa-mc-body'>" + voci.map((v, i) => {
      const tagli = M.sottoprodotti(v.d, v.f);
      return "<div class='sa-spt-b' data-spt-box='" + i + "'><div class='sa-spt-t'>" + esc(v.d) + " <span class='fl'>· " + esc(v.f) + "</span></div>"
        + (spOk
          ? "<div data-spt-righe>" + (tagli.length ? tagli.map(sptRiga).join("") : (PUO_BASE ? sptRiga(null) : "<div class='fl'>Nessuna divisione.</div>")) + "</div>"
            + "<div class='sa-spt-s' data-spt-somma></div>"
            + (PUO_BASE ? "<div class='sa-spt-a'><button type='button' class='btn pv-mini' data-spt-add>+ Aggiungi sottoprodotto</button> "
              + "<button type='button' class='btn pv-mini' data-spt-save>Salva</button> <span class='fl' data-spt-st></span></div>" : "")
          : "<div class='sa-nota'>La divisione in sottoprodotti si attiva quando il database avrà la tabella nuova.</div>")
        + "</div>";
    }).join("") + "<div class='sa-nota'>Le rese sono la percentuale del peso dell’intero; quello che manca a 100 è calo. Il costo di ogni taglio si calcola dal prezzo dell’intero "
      + "e lo trovi nel Food cost, cercando il taglio come ingrediente.</div></div></details>";
  })();
  /* Il benchmark e' un riquadro piccolo e chiuso: in vista solo il valore; con un clic si apre e mostra il campo, la fonte e la scelta del prodotto.
     Resta aperto o chiuso anche quando la scheda si ridisegna (dopo un salvataggio). */
  const bnVista = baseNum > 0 ? baseVal : (autoInp ? num(autoInp.p, 2) : "—");
  const bnTesta = "<i class='sa-sw-bn'></i><span class='sa-kl'><span>Benchmark</span></span>"
    + "<b class='sa-bn-val'>" + esc(bnVista) + "</b><span class='sa-bn-u'>€" + (um0 ? "/" + esc(um0) : "") + "</span>"
    + "<span id='" + inpId2 + "-st' class='sa-bn-st'></span>";
  const bnCorpo = "<div class='sa-mc-body'><div class='sa-bn-v'>"
    + "<input type='text' inputmode='decimal' id='" + inpId2 + "'" + RO_BASE
    + (PUO_BASE ? " title='" + (autoInp ? "Vuoto vale l’automatico. " : "") + "Scrivi un prezzo per cambiarlo.'"
      : " title='Sola lettura per il tuo livello'")
    + " data-base-k='" + esc(baseK) + "' value='" + esc(baseVal) + "'"
    + " placeholder='" + (autoInp ? num(autoInp.p, 2) : "—") + "'>"
    + "<span class='sa-bn-u'>€" + (um0 ? "/" + esc(um0) : "") + "</span>"
    + (baseNum > 0 ? "<span class='sa-tag on'>a mano</span>" : auto ? "<span class='sa-tag" + (auto.scelto ? " on" : "") + "'>"
      + (auto.scelto ? "scelto" : "auto") + "</span>" : "")
    + "</div>"
    + (bnSrc ? "<div class='sa-bn-src'>" + bnSrc + "</div>" : "")
    + (baseDa ? "<div class='sa-bn-src'>Avevi scritto in €/" + esc(baseDa.u) + " (" + esc(baseDa.v) + "): diviso per "
      + (cu.a === "KG" ? "il peso" : "il conteggio") + " vale " + esc(baseVal) + " €/" + esc(cu.a) + ".</div>" : "")
    + (auto && auto.sceltoNo ? "<div class='sa-bn-src'>⚠️ Il prodotto scelto come benchmark non è stato comprato negli ultimi 12 mesi: vale il più basso.</div>" : "")
    + (auto && auto.k ? "<div class='sa-bn-sc'>" + bsTasto(auto.k) + "<div class='bsc' data-bsc-host hidden></div></div>" : "")
    + "</div>";
  /* senza prezzi non c'e' il riquadro «Ultimo»: il benchmark resta la pillola di prima */
  const bnHtml = "<details class='sa-mc sa-bn' data-mc='bn' data-bn-det" + (mcAperto("bn") ? " open" : "") + "><summary>" + bnTesta + "</summary>" + bnCorpo + "</details>";
  const bnHint = "<div class='sa-bn-hint' title='Clic sul riquadro: il benchmark'><i class='sa-sw-bn'></i>Benchmark <b>" + esc(bnVista) + "</b> €" + (um0 ? "/" + esc(um0) : "") + " <span aria-hidden='true'>↻</span></div>";
  const bnTag = baseNum > 0 ? "<span class='sa-tag on'>a mano</span>" : auto && auto.scelto ? "<span class='sa-tag on'>scelto</span>" : "";
  const bnRetro = "<div class='sa-bn-top'>"
    + "<span class='sa-bn-tt' title='Tocca un punto libero per tornare a Ultimo'><i class='sa-sw-bn'></i><span class='sa-kl'><span>Benchmark</span></span></span>" + bnTag + "<span id='" + inpId2 + "-st' class='sa-bn-st'></span></div>"
    + "<div class='sa-bn-main'><input type='text' inputmode='decimal' id='" + inpId2 + "'" + RO_BASE
    + (PUO_BASE ? " title='" + (autoInp ? "Vuoto vale l’automatico. " : "") + "Scrivi un prezzo per cambiarlo.'" : " title='Sola lettura per il tuo livello'")
    + " data-base-k='" + esc(baseK) + "' value='" + esc(baseVal) + "' placeholder='" + (autoInp ? num(autoInp.p, 2) : "—") + "' aria-label='Benchmark in euro'>"
    + "<span class='sa-bn-u'>€" + (um0 ? "/" + esc(um0) : "") + "</span></div>"
    + (bnMeta ? "<div class='sa-bn-meta'>" + bnMeta + (baseNum > 0 ? " · automatico <b>" + esc(M.nfmt(auto.p, 2, 2)) + " €" + umPx + "</b>" : "") + "</div>" : "")
    + bnProd
    + (!auto && !(baseNum > 0) ? "<div class='sa-bn-meta'>Nessun prezzo di riferimento negli ultimi 12 mesi" + (PUO_BASE ? ": scrivine uno nel campo." : ".") + "</div>" : "")
    + (baseDa ? "<div class='sa-bn-meta'>Scritto in €/" + esc(baseDa.u) + " (" + esc(baseDa.v) + "): vale " + esc(baseVal) + " €/" + esc(cu.a) + ".</div>" : "")
    + (auto && auto.sceltoNo ? "<div class='sa-bn-meta sa-bn-avv'>⚠️ Il prodotto scelto non è stato comprato negli ultimi 12 mesi: vale il più basso.</div>" : "")
    + (auto && auto.k ? "<div class='sa-bn-sc'>" + bsTasto(auto.k) + "<div class='bsc' data-bsc-host hidden></div></div>" : "");
  const d0 = serie.length ? serie[0].d : "", d1 = serie.length ? serie[serie.length - 1].d : "";
  /* ⚖️ come si conta il cibo (D-114): una voce per descrizione + fornitore + unita' della fattura */
  const pk = coppiePeso(x);
  const umc = [];
  const notaIdPfx = "rpan-nota-" + baseK.replace(/[^a-zA-Z0-9]/g, "_").slice(0, 72);
  /* Unita' proposta al promemoria (D-064): quella di riferimento del prodotto (FOOD KG,
     BEVERAGE LT, eccezioni del cliente), non piu' KG per tutti. Il Benchmark qui sopra
     resta sull'UM della fattura, perche' si confronta con quei prezzi. */
  const umRif = (M.unitaRif && M.unitaRif((x.descForn && x.descForn[forn0]) || x.nome, forn0, x.macro)) || "KG";
  /* Data di default: oggi in formato gg/mm/aaaa */
  const oggi = (function () {
    const d = new Date(); const z = n => String(n).padStart(2, "0");
    return z(d.getDate()) + "/" + z(d.getMonth() + 1) + "/" + d.getFullYear();
  }());
  const canId    = "merc-det-" + (Math.random() * 1e9 | 0);

  /* `fermo` (D-134): la stessa scheda ridisegnata coi dati nuovi, senza animazioni d'ingresso */
  K.inner.classList.toggle("sa-fermo", !!fermo);
  K.res.style.display = "block";
  document.body.style.overflow = "hidden";
  /* La barra del periodo resta sopra la scheda e si usa (D-135): `mdz-scheda` la alza sopra la
     finestra (cruscotto.html) e il pannello parte sotto il suo bordo, misurato qui. Cambiare periodo
     rifa' la pagina e la scheda si riapre coi dati nuovi (D-134). */
  const barra = document.getElementById("mdz-barra");
  const riallinea = () => { const b2 = document.getElementById("mdz-barra"); document.documentElement.style.setProperty("--sa-top", (b2 ? Math.max(0, Math.round(b2.getBoundingClientRect().bottom)) : 0) + "px"); };
  riallinea();
  window.MEDUZA_SCHEDA_RIALLINEA = riallinea;
  document.documentElement.classList.add("mdz-scheda");
  /* Si chiude con la ✕ (D-134, richiesta del cliente): il clic fuori dal pannello non chiude piu'.
     Esc chiude, ma non mentre si scrive in un campo. La scheda si ridisegna nello stesso contenitore
     (promemoria salvato, riga del minimo, ridisegno della pagina): il gestore di prima si toglie, se
     no se ne accumulerebbe uno per volta. */
  K.res.onclick = null;
  if (K.res._escHandler) document.removeEventListener("keydown", K.res._escHandler);
  K.res._escHandler = function (e) {
    if (e.key === "Escape" && !(e.target && e.target.closest && e.target.closest("input,textarea,select"))) chiudiModale();
  };
  document.addEventListener("keydown", K.res._escHandler);
  /* chi e' aperto e dove si era arrivati: lo riapre MEDUZA_RIAPRI_SCHEDA dopo ogni ridisegno */
  const aperta = _aperta = { q: { prodotto: x.nome, fornitore: forn0, unita: um0, ampio: !!x._ampio }, x, K, y: fermo && _aperta ? _aperta.y : 0, uq: fermo && _aperta ? !!_aperta.uq : false, sg: fermo && _aperta ? !!_aperta.sg : false };
  K.res.onscroll = function () { aperta.y = K.res.scrollTop; };

  function chiudiModale() { if (_aperta === aperta) _aperta = null; K.chiudi(); }

  /* «Escludi» una fattura dai prezzi (D-154): con il permesso dei benchmark e la tabella su Neon */
  const escManca = window.FATT_ESCLUSE_OK === false;
  const puoEsc = PUO_BASE && !escManca;
  /* «📂 Sposta» (D-144): dove sta il prodotto, da una sua riga; spento senza la tabella su Neon */
  /* Anche un prodotto senza quantita' o senza unita' («SERVIZI DI VENDITA», luce e gas: 0,0 n/d) si sposta: non ha righe con un
     prezzo per unita', quindi la riga della classe si prende dalle sue righe in fattura, tutte (richiesta del cliente, 31/10). */
  const rigaCl = PX.reduce((t, p) => t || (p.righe && p.righe[0]) || null, null) || (x.rr && x.rr[0]) || null;
  const cl = M.classeDi ? M.classeDi(rigaCl) : null;
  const spOk = window.CLASSI_MAN_OK !== false;
  /* «🗑 Cestina» sta dentro «Organizza» (Walter, 28/11); fuori resta solo dove Organizza non si puo' aprire */
  const ceBtn = PUO_BASE && window.CESTINO_OK !== false && x.descForn
    ? "<button type='button' class='sa-btn' data-cest-apri title='Metti il prodotto nel cestino: esce da Articoli, prezzi e alert. Per 30 giorni si ripristina'>🗑 Cestina</button>" : "";
  const dentroSp = !!cl && PUO_BASE && spOk;     // D-237: «Sottogruppo» e «Unità e quantità» stanno dentro il pannello Sposta, quando c'e'
  const spBtn = !cl ? "" : "<button type='button' class='sa-btn' data-sp-apri"
    + (PUO_BASE && spOk ? " title='Sposta in un’altra categoria, sottocategoria o gruppo, anche nuovi'"
      : " disabled title='" + (PUO_BASE ? "Non ancora disponibile: manca la tabella sul database"
        : "Sola lettura per il tuo livello") + "'")
    + ">🗂 Organizza" + (cl.man ? " · a mano" : "") + "</button><span class='p sm' data-sp-msg></span>";

  /* D-133: testata (percorso, nome, fornitore · quantita' · spesa, azioni), poi i prezzi con il
     benchmark, il grafico e subito sotto le sue fatture (un clic su un punto le apre), infine
     promemoria e unita' di misura. */
  K.inner.innerHTML =
    "<div class='sa-h'><div class='sa-h-t'>" + breadcrumb(x)
    + "<div class='sa-nome'>" + esc(x.nome) + "</div></div>"
    + "<button type='button' id='" + K.id + "-close' class='sa-x' aria-label='Chiudi' title='Chiudi (Esc)'>✕</button>"
    + "</div>"
    + "<div class='sa-meta'><div class='sa-fatti'><span><b>" + esc(forn) + "</b></span>"
    + (O.periodo.length ? "<span data-omaggi-quantita>" + esc([...qtyConOmaggi].map(([u, q]) => M.nfmt(q, 0, 4) + (u === M.UM_ND ? " senza unità" : " " + u)).join(" · ")) + " ricevuti (omaggi inclusi)</span>"
      : "<span>" + esc(qtyStr) + " acquistati</span>") + "<span><b>" + esc(totStr) + "</b> di spesa</span>"
    + (prezzoMedio != null ? "<span data-sa-medio><b>" + esc(e2(prezzoMedio)) + "</b> a " + esc(O.periodo.length && unitaOmaggio(umMedia) ? umMedia.toLowerCase() : um0 ? um0.toLowerCase() : "unità") + (omaggiInMedia ? " (medio, omaggi inclusi)" : " (medio)") + "</span>" : "")
    + (quotaMacro != null ? "<span><b>" + esc(num(quotaMacro, 1)) + "%</b> degli acquisti di " + esc(macroX) + "</span>" : "")
    + "</div>"
    + "<div class='sa-az'>"
    + "<button type='button' class='sa-btn' data-alert-prod='" + esc(x.nome) + "' data-alert-forn='" + esc(forn0) + "'>"
    + "↗ Monitoraggio</button>"
    /* «+ Preventivo» (D-108): l'articolo va nella lista da far quotare ad altri fornitori, senza
       lasciare la scheda. Solo per chi ha il permesso Preventivi. */
    + (PV ? "<button type='button' class='sa-btn" + (PV.ha(x) ? " on" : "") + "' data-prev-add>"
      + (PV.ha(x) ? "✓ Nella lista dei preventivi" : "+ Preventivo") + "</button>"
      + "<button type='button' class='sa-btn' data-prev-apri" + (PV.ha(x) ? "" : " hidden") + ">↗ Apri Preventivi</button>" : "")
    /* «🚩 Segnala» (D-246): l'articolo va fra le Note articoli, dove si aggiungono i commenti */
    + (NA ? notaBottone(x) : "")
    /* «📋 Ricevimento» (D-280): le schede HACCP di ricevimento materie prime di questo prodotto (crea, modifica, stampa) */
    + (window.MEDUZA_RICEVIMENTO && window.MEDUZA_RICEVIMENTO.puo() ? "<button type='button' class='sa-btn' data-ric-apri title='Schede di ricevimento materie prime (HACCP)'>📋 Ricevimento</button>" : "")
    + spBtn
    + (dentroSp ? "" : ceBtn)
    /* «📊 Centri» (D-190): a quale centro di costo va la spesa del prodotto, accanto allo «Sposta» */
    + (RP ? RP.bottoneHtml() : "")
    /* Dove lo «Sposta» non si puo' aprire (sola lettura, tabella mancante, prodotto senza righe) i due tasti restano fuori, come prima:
       «Unità e quantità» si legge anche in sola lettura e non deve sparire con lui */
    + (dentroSp ? "" : (sgOn(x) ? sgBottone(x, aperta.sg) : "") + uqBottone(aperta.uq))
    + "</div></div>"
    + ncTxt
    + (x._ampio ? "<div class='sa-nota'>Nel periodo scelto questo articolo non è stato comprato: la scheda mostra gli ultimi 12 mesi, dal "
      + esc(dIT(x._ampio.from)) + " al " + esc(dIT(x._ampio.to)) + ", gli stessi su cui si calcola il benchmark.</div>" : "")
    + (dentroSp ? spostaHtml(x, cl, { aperto: aperta.sg || aperta.uq, sgBtn: sgOn(x) ? sgBottone(x, aperta.sg) : "", sgPan: sgOn(x) ? sgPannello(aperta.sg) : "",
      uqBtn: uqBottone(aperta.uq), uqPan: uqPannello(x, umc, pk, aperta.uq), ceBtn }) : (PUO_BASE && spOk ? spostaHtml(x, cl) : "")
      + (sgOn(x) ? sgPannello(aperta.sg) : ""))
    + (dentroSp ? "" : uqPannello(x, umc, pk, aperta.uq))
    + (RP ? RP.pannelloHtml() : "")
    + pxHtml.replace("<div class='sa-px'>", scartiHtml && !piatto ? "<div class='sa-px sa-px5'>" : "<div class='sa-px'>").replace("<!--SC-->", scartiHtml).replace("<!--BNH-->", bnHint).replace("<!--BNB-->", bnRetro)
    /* Le micro sezioni in una riga ordinata sopra il grafico: benchmark (D-262), budget di spesa (D-263), scarto, sottoprodotti */
    + "<div class='sa-mcs'>" + (px ? "" : bnHtml) + bdgBlocco(x) + (px ? "" : scartiHtml) + sottoHtml + omaggiHtml(O, umMedia) + "</div>"
    + "<div class='sa-ch'>"
    + "<div class='sa-ch-h'><span class='sa-ch-t'>Storico prezzi</span><span class='sa-ch-s'>€" + umPx
    + (serie.length ? " · " + num(serie.length) + (serie.length === 1 ? " data" : " date") + " · " + esc(dIT(d0))
      + (d1 !== d0 ? " – " + esc(dIT(d1)) : "") : "") + "</span></div>"
    + (serie.length
        ? "<div class='sa-cv'><canvas id='" + canId + "' tabindex='0'"
          + " aria-label='Storico prezzi: frecce per scorrere le date, Invio per le fatture del giorno'></canvas>"
          + "<div id='" + canId + "-tt' class='sa-tt' role='status'></div></div>"
        : "<div class='sd' style='margin:4px 2px 8px'>⚠️ Nel periodo nessuna riga di questo prodotto ha un prezzo per "
          + "unità (quantità mancante, note di credito od omaggi): niente grafico. La spesa totale è comunque corretta.</div>")
    + "</div>"
    + fattureArticolo(px, umPx, canId, puoEsc, (x.rr || []).filter(r => !r.nc && !(r.totale < 0)))
    + noteCreditoArticolo(x, um0, canId)
    + escluseArticolo(x, puoEsc, PUO_BASE && escManca)
    /* Promemoria: header + pulsante + storico collassabile */
    + "<div class='sa-prm'>"
    + "<div class='sa-prm-h'><span>📋 Promemoria"
    + (notaArr.length ? " <span class='sa-prm-n'>" + notaArr.length + "</span>" : "") + "</span>"
    + (PUO_PRM ? "<button type='button' id='" + notaIdPfx + "-add' class='sa-btn'>&#43; Aggiungi</button>" : "")
    + "</div>"
    /* Form nuovo (nascosto) */
    + "<div id='" + notaIdPfx + "-form' style='display:none;padding:10px 12px;"
    + "border-top:1px solid var(--line);background:var(--sa-k)'>"
    + "<div class='ed-r'><div class='ed-c'>"
    + "<div style='display:grid;grid-template-columns:1fr 1fr;gap:8px'>"
    + "<div><label style='font-size:11px;color:var(--tx2);display:block;margin-bottom:2px'>PREZZO \u20ac</label>"
    + "<input id='" + notaIdPfx + "-p' type='text' inputmode='decimal' placeholder='es. 2,80'"
    + " style='width:100%;box-sizing:border-box;font:inherit;font-size:13.5px;"
    + "padding:4px 7px;border:1px solid var(--line);border-radius:4px;"
    + "background:var(--sa-bg);color:var(--tx)'></div>"
    + "<div><label style='font-size:11px;color:var(--tx2);display:block;margin-bottom:2px'>UNIT\u00c0</label>"
    + "<input id='" + notaIdPfx + "-u' type='text' placeholder='" + esc(umRif) + "' value='" + esc(umRif) + "'"
    + " style='width:100%;box-sizing:border-box;font:inherit;font-size:13.5px;"
    + "padding:4px 7px;border:1px solid var(--line);border-radius:4px;"
    + "background:var(--sa-bg);color:var(--tx)'></div>"
    + "<div style='grid-column:1/-1'><label style='font-size:11px;color:var(--tx2);display:block;margin-bottom:2px'>FORNITORE</label>"
    + "<input id='" + notaIdPfx + "-f' type='text' placeholder='es. Rossi Forniture Srl'"
    + " style='width:100%;box-sizing:border-box;font:inherit;font-size:13.5px;"
    + "padding:4px 7px;border:1px solid var(--line);border-radius:4px;"
    + "background:var(--sa-bg);color:var(--tx)'></div>"
    + "<div><label style='font-size:11px;color:var(--tx2);display:block;margin-bottom:2px'>DATA</label>"
    + "<input id='" + notaIdPfx + "-d' type='text' value='" + esc(oggi) + "'"
    + " style='width:100%;box-sizing:border-box;font:inherit;font-size:13.5px;"
    + "padding:4px 7px;border:1px solid var(--line);border-radius:4px;"
    + "background:var(--sa-bg);color:var(--tx)'></div>"
    + "</div></div>"
    + "<div class='ed-az'>"
    + "<button id='" + notaIdPfx + "-save'"
    + " style='font:inherit;font-size:13.5px;padding:3px 12px;"
    + "border:none;border-radius:4px;background:#238636;color:#fff;cursor:pointer'>Salva</button>"
    + "<button id='" + notaIdPfx + "-cancel'"
    + " style='font:inherit;font-size:13.5px;padding:3px 10px;"
    + "border:1px solid var(--line);border-radius:4px;"
    + "background:none;color:var(--tx2);cursor:pointer'>Annulla</button>"
    + "<span id='" + notaIdPfx + "-st' class='ed-st'></span>"
    + "</div></div></div>"
    /* Storico: lista collassabile, chiusa di default */
    + (notaArr.length
      ? "<details style='margin:0;border-top:1px solid var(--line)'>"
        + "<summary style='cursor:pointer;list-style:none;padding:7px 12px;"
        + "font-size:13.5px;color:var(--tx2)'>&#9656; Storico ("
        + notaArr.length + " voc" + (notaArr.length === 1 ? "e" : "i") + ")</summary>"
        + "<div style='padding:0 12px 10px'>"
        + notaArr.map(function(v, i) {
            const rid = notaIdPfx + "-r" + i;
            const rie = [
              v.prezzo ? v.prezzo + "\u00a0\u20ac/" + (v.unita || "KG") : "",
              v.fornitore || "", v.data || "",
            ].filter(Boolean).join(" \u00b7 ");
            return "<details style='border:1px solid var(--line);border-radius:5px;"
              + "margin-top:6px;overflow:hidden'>"
              + "<summary style='cursor:pointer;list-style:none;display:flex;"
              + "align-items:center;justify-content:space-between;"
              + "padding:6px 10px;font-size:13.5px'>"
              + "<span>" + esc(rie || "(vuoto)") + "</span>"
              + "</summary>"
              + "<div style='padding:8px 10px;border-top:1px solid var(--line);"
              + "background:var(--sa-k)'>"
              + "<div class='ed-r'><div class='ed-c'>"
              + "<div style='display:grid;grid-template-columns:1fr 1fr;gap:6px'>"
              + "<div><label style='font-size:11px;color:var(--tx2);display:block;margin-bottom:2px'>PREZZO \u20ac</label>"
              + "<input" + RO_PRM + " id='" + rid + "-p' value='" + esc(v.prezzo||"") + "' type='text'"
              + " style='width:100%;box-sizing:border-box;font:inherit;font-size:13.5px;"
              + "padding:3px 6px;border:1px solid var(--line);border-radius:4px;"
              + "background:var(--sa-bg);color:var(--tx)'></div>"
              + "<div><label style='font-size:11px;color:var(--tx2);display:block;margin-bottom:2px'>UNIT\u00c0</label>"
              + "<input" + RO_PRM + " id='" + rid + "-u' value='" + esc(v.unita||"KG") + "' type='text'"
              + " style='width:100%;box-sizing:border-box;font:inherit;font-size:13.5px;"
              + "padding:3px 6px;border:1px solid var(--line);border-radius:4px;"
              + "background:var(--sa-bg);color:var(--tx)'></div>"
              + "<div style='grid-column:1/-1'><label style='font-size:11px;color:var(--tx2);display:block;margin-bottom:2px'>FORNITORE</label>"
              + "<input" + RO_PRM + " id='" + rid + "-f' value='" + esc(v.fornitore||"") + "' type='text'"
              + " style='width:100%;box-sizing:border-box;font:inherit;font-size:13.5px;"
              + "padding:3px 6px;border:1px solid var(--line);border-radius:4px;"
              + "background:var(--sa-bg);color:var(--tx)'></div>"
              + "<div><label style='font-size:11px;color:var(--tx2);display:block;margin-bottom:2px'>DATA</label>"
              + "<input" + RO_PRM + " id='" + rid + "-d' value='" + esc(v.data||"") + "' type='text'"
              + " style='width:100%;box-sizing:border-box;font:inherit;font-size:13.5px;"
              + "padding:3px 6px;border:1px solid var(--line);border-radius:4px;"
              + "background:var(--sa-bg);color:var(--tx)'></div>"
              + "</div></div>"
              + "<div class='ed-az'>"
              + (PUO_PRM ? "<button data-nota-save='" + i + "'"
              + " style='font:inherit;font-size:13.5px;padding:2px 10px;"
              + "border:none;border-radius:4px;background:#238636;color:#fff;cursor:pointer'>Salva</button>"
              + "<button data-nota-del='" + i + "'"
              + " style='font:inherit;font-size:13.5px;padding:2px 10px;"
              + "border:1px solid var(--bad,#f85149);border-radius:4px;"
              + "background:none;color:var(--bad,#f85149);cursor:pointer'>Elimina</button>" : "")
              + "<span id='" + rid + "-st' class='ed-st'></span>"
              + "</div></div></div></details>";
          }).join("")
        + "</div></details>"
      : "")
    + "</div>"
    ;

  /* Bottone ✕ */
  const btnClose = document.getElementById(K.id + "-close");
  if (btnClose) btnClose.onclick = chiudiModale;
  if (PUO_BASE && spOk) agganciaSposta(K, x, cl, aperta);
  if (sgOn(x)) agganciaSottogruppo(K, x, aperta);
  if (RP && rigaCl) RP.aggancia(K, x, rigaCl);
  agganciaEscluse(K, aperta);
  /* Fatture dell'articolo: il clic su tutta la riga apre la fattura (non solo sul «📄 Apri») */
  K.inner.querySelectorAll("tr[data-ff-url]").forEach(function (tr) {
    tr.addEventListener("click", function (e) {
      if (e.target.closest && e.target.closest("a,button,input,select,textarea")) return;
      window.open(tr.getAttribute("data-ff-url"), "_blank", "noopener,noreferrer");
    });
  });

  /* ⚖️ Unita' di misura (D-114): dopo una scelta i numeri cambiano dappertutto, quindi si ridisegna la
     pagina e la scheda si riapre sullo stesso articolo, coi prezzi nella nuova unita' */
  const btnCe = K.inner.querySelector("[data-cest-apri]");
  if (btnCe) btnCe.onclick = function () {
    const coppie = [];
    for (const [f, ds] of Object.entries(x.descForn || {})) for (const d of ds) coppie.push({ azione: "cestina", descrizione: d, fornitore: f, prodotto: x.nome, categoria: x.cat });
    if (!coppie.length) return;
    if (!confirm("Metti «" + x.nome + "» nel cestino?\n\nEsce da Articoli, prezzi e alert, anche per le fatture che arriveranno con la stessa descrizione. "
      + "Per 30 giorni lo ripristini dal Cestino (in fondo ad Articoli, o in Setup); dopo resta escluso per sempre.")) return;
    btnCe.disabled = true;
    postPb({ cestino: coppie }).then(function (j) {
      M.cestinoScritto(j.scritto);
      K.chiudi();
      window.MEDUZA_RENDER_TIENI();
    }, function (err) { btnCe.disabled = false; btnCe.title = "⚠ non cestinato: " + (err && err.message ? err.message : "errore"); alert("Non cestinato: " + (err && err.message ? err.message : "errore")); });
  };
  const btnUq = K.inner.querySelector("[data-uq-apri]"), boxUq = K.inner.querySelector("[data-uq]");
  if (btnUq && boxUq) btnUq.onclick = function () {
    boxUq.hidden = !boxUq.hidden;
    aperta.uq = !boxUq.hidden;
    btnUq.classList.toggle("on", aperta.uq);
    if (aperta.uq) boxUq.scrollIntoView({ block: "nearest" });
  };
  const umBox = K.inner.querySelector("[data-um-box]");
  if (umBox) umBox.addEventListener("change", function (e) {
    const sel = e.target.closest && e.target.closest("select[data-umx]");
    const c = sel && sel.value && umc[+sel.dataset.umx];
    if (c) salvaUnitaMan(c, sel, sel.parentElement.querySelector("[data-umx-st]"), function () { window.MEDUZA_RENDER_TIENI(); });
  });
  const pkBox = K.inner.querySelector("[data-pk-box]");
  if (pkBox) agganciaPeso(pkBox, pk, function () { window.MEDUZA_RENDER_TIENI(); });

  /* sottoprodotti (D-232): righe aggiunte e tolte a schermo, il costo di ogni taglio che si aggiorna mentre si scrive, e un solo salvataggio */
  const vociSpt = [];
  for (const [f, ds] of Object.entries(x.descForn || {})) for (const d of ds) if (M.sottoprodottiAmmessi && M.sottoprodottiAmmessi(d)) vociSpt.push({ d: d, f: f });
  K.inner.querySelectorAll("[data-spt-box]").forEach(function (box) {
    const v = vociSpt[+box.dataset.sptBox];
    if (!v) return;
    const num = t => { const s = String(t || "").replace(/\s/g, "").replace(",", "."); return s !== "" && isFinite(s) ? Number(s) : NaN; };
    const leggi = () => [...box.querySelectorAll("[data-spt-r]")].map(r => ({
      nome: r.querySelector("[data-spt-n]").value.replace(/\s+/g, " ").trim(),
      resa: num(r.querySelector("[data-spt-p]").value), vTxt: r.querySelector("[data-spt-v]").value.trim(),
      valore: r.querySelector("[data-spt-v]").value.trim() === "" ? 1 : num(r.querySelector("[data-spt-v]").value), riga: r }));
    const ricalcola = () => {
      const tt = leggi(), buoni = tt.filter(t => t.nome && t.resa > 0 && t.valore > 0);
      const somma = tt.reduce((s, t) => s + (t.resa > 0 ? t.resa : 0), 0);
      const sm = box.querySelector("[data-spt-somma]");
      if (sm) sm.innerHTML = tt.length ? "Rese: <b>" + esc(M.nfmt(somma, 0, 2)) + "%</b>" + (somma > 100.0001 ? " <span class='dn'>— oltre 100%</span>" : somma < 99.9999 ? " · calo " + esc(M.nfmt(100 - somma, 0, 2)) + "%" : "") : "";
      /* il costo al kg di ogni taglio, se l'ultimo prezzo e' al kg */
      const costi = px && px.unita === "KG" && px.ult && M.costoSottoprodotti ? M.costoSottoprodotti(buoni.map(t => ({ nome: t.nome, resa: t.resa, valore: t.valore })), px.ult.p) : [];
      tt.forEach(t => {
        const c = t.riga.querySelector("[data-spt-c]"), k = t.nome ? costi.find(y => y.nome === t.nome) : null;
        if (c) c.textContent = k ? M.nfmt(k.costoKg, 2, 2) + " €/kg" : "";
      });
    };
    box.addEventListener("input", ricalcola);
    box.addEventListener("click", function (e) {
      const b = e.target.closest && e.target.closest("button[data-spt-add], button[data-spt-del], button[data-spt-save]");
      if (!b || !box.contains(b) || b.disabled) return;
      if (b.hasAttribute("data-spt-add")) { box.querySelector("[data-spt-righe]").insertAdjacentHTML("beforeend", sptRiga(null)); ricalcola(); const n = box.querySelectorAll("[data-spt-n]"); n[n.length - 1].focus(); return; }
      if (b.hasAttribute("data-spt-del")) { b.closest("[data-spt-r]").remove(); ricalcola(); return; }
      /* Salva */
      const st = box.querySelector("[data-spt-st]"), no = m => { if (st) st.textContent = "⚠️ " + m; };
      const tt = leggi().filter(t => t.nome || t.vTxt !== "" || !isNaN(t.resa));
      for (const t of tt) {
        if (!t.nome) return no("scrivi il nome di ogni sottoprodotto");
        if (!(t.resa > 0 && t.resa <= 100)) return no("«" + t.nome + "»: la resa è una percentuale sopra 0 e fino a 100");
        if (!(t.valore >= 0.1 && t.valore <= 10)) return no("«" + t.nome + "»: il coefficiente va da 0,1 a 10");
      }
      if (new Set(tt.map(t => t.nome.toLowerCase())).size !== tt.length) return no("due sottoprodotti hanno lo stesso nome");
      if (tt.reduce((s, t) => s + t.resa, 0) > 100.0001) return no("le rese non possono superare 100%");
      if (st) st.textContent = "salvo…";
      box.querySelectorAll("button, input").forEach(y => { y.disabled = true; });
      postPb({ sottoprodotti: [{ descrizione: v.d, fornitore: v.f, tagli: tt.map(t => ({ nome: t.nome, resa: t.resa, valore: t.valore })) }] }).then(function (j) {
        M.sottoprodottiScritti((j.scritto || [])[0]);
        aperta.msg = "✓ sottoprodotti salvati"; aperta.msgSel = "[data-spt-st]";
        window.MEDUZA_RENDER_TIENI();
      }).catch(function (err) {
        box.querySelectorAll("button, input").forEach(y => { y.disabled = false; });
        if (st) st.textContent = "non salvato: " + (err && err.message ? err.message : "errore");
      });
    });
    ricalcola();
  });

  /* «🚩 Segnala»: un clic segnala l'articolo, un altro toglie il flag (con i suoi commenti: chiede conferma se ce ne sono) */
  const btnNa = K.inner.querySelector("[data-na-flag]"), btnNaApri = K.inner.querySelector("[data-na-apri]");
  if (window.MEDUZA_NOTE_ART && window.MEDUZA_NOTE_ART.puo()) {
    const NA = window.MEDUZA_NOTE_ART, msg = K.inner.querySelector("[data-na-msg]");
    if (!NA._caricate) { NA._caricate = true; NA.carica().then(() => { if (_aperta === aperta && K.inner.contains(btnNa)) schedaArticolo(x, K, true); }); }
    if (btnNa) btnNa.onclick = function () {
      const n = NA.ha(x);
      if (n && n.commenti.length && !confirm("Togliere il flag cancella la nota e i suoi " + n.commenti.length + " commenti. Continuare?")) return;
      btnNa.disabled = true;
      (n ? NA.togli(x) : NA.segnala(x)).then(function () { if (_aperta === aperta) schedaArticolo(x, K, true); })
        .catch(function (e) { btnNa.disabled = false; if (msg) msg.textContent = "non salvato: " + (e && e.message ? e.message : "errore"); });
    };
    if (btnNaApri) btnNaApri.onclick = function () { chiudiModale(); if (window.MEDUZA_NAV) window.MEDUZA_NAV("noteart"); };
  }

  const btnRic = K.inner.querySelector("[data-ric-apri]");
  if (btnRic && window.MEDUZA_RICEVIMENTO) btnRic.onclick = function () { window.MEDUZA_RICEVIMENTO.apri(x); };

  /* «+ Preventivo»: un clic la mette nella lista, un altro la toglie; «Apri Preventivi» porta alla scheda */
  const btnPrev = K.inner.querySelector("[data-prev-add]"), btnPrevApri = K.inner.querySelector("[data-prev-apri]");
  if (btnPrev && PV) {
    btnPrev.onclick = function () {
      if (PV.ha(x)) PV.togli(x);
      else if (!PV.aggiungi(x)) { btnPrev.textContent = "Lista piena (300 prodotti)"; return; }
      const dentro = PV.ha(x);
      btnPrev.textContent = dentro ? "✓ Nella lista dei preventivi (" + PV.n() + ")" : "+ Preventivo";
      btnPrev.classList.toggle("on", dentro);
      if (btnPrevApri) btnPrevApri.hidden = !dentro;
    };
  }

  /* La riga del minimo (D-133): la sua scheda prende il posto di questa, nello stesso contenitore.
     Si cerca per nome della referenza, poi per descrizione della fattura, come dal Benchmark (D-131). */
  const btnMin = K.inner.querySelector("[data-sa-min]");
  if (btnMin && auto) btnMin.onclick = function () {
    const r = auto.r || {}, q = p => trovaArticolo({ prodotto: p, fornitore: auto.f, unita: r.unita || px.unita }, true);
    const x2 = q(r.prodotto) || q(r.descrizione);
    if (!x2) { btnMin.disabled = true; btnMin.title = "Questo articolo non si trova fra gli articoli degli ultimi 12 mesi"; return; }
    schedaArticolo(x2, K);
    K.res.scrollTop = 0;
    K.inner.classList.remove("sa-anim"); void K.inner.offsetWidth; K.inner.classList.add("sa-anim");
  };
  agganciaBudget(K, x, aperta);
  agganciaOmaggi(K, O, aperta);
  K.inner.querySelectorAll("[data-sc-r]").forEach(function (r) {
    const inp = r.querySelector("[data-sc-i]"), st = r.querySelector("[data-sc-st]"), nn = r.querySelector("[data-sc-n]");
    if (!inp || inp.readOnly) return;
    const val = () => { const t = String(inp.value).trim().replace(",", "."); return t === "" ? null : Number(t); };
    const prezzo = Number(r.dataset.scP);
    /* il prezzo netto si aggiorna mentre si scrive; il salvataggio parte all'uscita dal campo o con Invio */
    inp.addEventListener("input", function () {
      const v = val();
      if (nn) nn.textContent = (prezzo > 0 && v > 0 && v < 100) ? M.nfmt(M.prezzoNettoScarto(prezzo, v), 2, 2) + " €" + r.dataset.scU : "—";
      if (st) st.textContent = "";
    });
    const salva = function () {
      const v = val();
      if (v !== null && !(v >= 0 && v < 100)) { if (st) st.textContent = "⚠ da 0 a 99,99"; return; }
      const nuovo = v === null || v === 0 ? null : Math.round(v * 100) / 100;
      const gia = M.scartoProdotto(r.dataset.scD, r.dataset.scF);
      if ((gia == null ? null : gia) === nuovo) return;
      inp.disabled = true; if (st) st.textContent = "salvo…";
      fetch("/api/foodcost", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ azione: "scarto", forn: r.dataset.scF, desc: r.dataset.scD, scarto: nuovo }) })
        .then(function (res) { if (res.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); } return res.json().then(function (j) { return { ok: res.ok, j: j }; }); })
        .then(function (e) {
          if (!e.ok) throw new Error((e.j && e.j.errore) || "non salvato");
          M.scartoScritto(e.j.scritto);
          try { if (window.MEDUZA_FOODCOST && window.MEDUZA_FOODCOST.rifaiIndice) window.MEDUZA_FOODCOST.rifaiIndice(); } catch (x2) { /* il food cost si rifa' alla prossima apertura */ }
          /* le distinte leggono lo scarto del prodotto a ogni calcolo: ridisegnando, il food cost e' gia' quello nuovo */
          aperta.msg = "✓ scarto salvato: food cost aggiornato"; aperta.msgSel = "[data-sc-st]";
          window.MEDUZA_RENDER_TIENI();
        })
        .catch(function (err) { inp.disabled = false; if (st) st.textContent = "⚠ non salvato: " + (err && err.message ? err.message : "errore"); });
    };
    inp.addEventListener("change", salva);
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); inp.blur(); } });
  });
  K.inner.querySelectorAll("[data-flip]").forEach(function (fl) {
    const gira = su => {
      fl.dataset.giro = su ? "1" : "";
      (window.MEDUZA_MC = window.MEDUZA_MC || {}).bn = !!su;
      fl.querySelector(".sa-f-fr").setAttribute("aria-hidden", su ? "true" : "false");
      fl.querySelector(".sa-f-bk").setAttribute("aria-hidden", su ? "false" : "true");
      /* facce nascoste fuori dal tab: non si arriva con la tastiera a un campo che non si vede */
      fl.querySelectorAll(".sa-f-bk input,.sa-f-bk button").forEach(e => { e.tabIndex = su ? 0 : -1; });
      const fr = fl.querySelector(".sa-f-fr"); fr.tabIndex = su ? -1 : 0;
      if (!su) { const h = fl.querySelector("[data-bsc-host]"); if (h) h.hidden = true; }      // rigirando si richiude la scelta del prodotto
    };
    gira(fl.dataset.giro === "1");
    /* un clic su un punto libero lo gira, davanti e dietro, quante volte si vuole; campi, pulsanti e link fanno il loro mestiere e non lo girano */
    const vivo = "input,textarea,select,button,a,label,[data-bsc-host],.bsc";
    fl.addEventListener("click", e => {
      const t = e.target;
      if (t.closest("[data-flip-ret]")) return gira(false);
      if (t.closest(vivo)) return;
      gira(fl.dataset.giro !== "1");
    });
    fl.querySelector("[data-flip-vai]").addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); gira(true); } });
    fl.addEventListener("keydown", e => { if (e.key === "Escape" && fl.dataset.giro === "1") { e.stopPropagation(); gira(false); } });
  });
  K.inner.querySelectorAll("details[data-mc]").forEach(function (d) {
    d.addEventListener("toggle", function () { (window.MEDUZA_MC = window.MEDUZA_MC || {})[d.dataset.mc] = d.open; });
  });
  const btnSc = K.inner.querySelector("[data-bn-sc]");
  if (btnSc && !btnSc.disabled) btnSc.onclick = function () {
    const host = K.inner.querySelector("[data-bsc-host]");
    if (!host.hidden) { host.hidden = true; return; }
    bsPannello(host, btnSc.dataset.bnSc, function () { aperta.msg = "✓ benchmark salvato"; window.MEDUZA_RENDER_TIENI(); });
  };
  if (btnPrevApri) btnPrevApri.onclick = function () {
    chiudiModale();
    if (window.MEDUZA_NAV) window.MEDUZA_NAV("preventivi");
  };

  /* Click "Vedi in Alert prezzi" */
  const btnAlert = K.inner.querySelector("[data-alert-prod]");
  if (btnAlert) {
    btnAlert.onclick = function () {
      chiudiModale();
      const prod = btnAlert.dataset.alertProd;
      if (window.MEDUZA_NAV) window.MEDUZA_NAV("alert", { evidenzia: prod });
    };
  }

  /* Aggancia input base nel pannello */
  if (B) {
    const el2 = document.getElementById(inpId2);
    if (el2 && !el2._baseHooked && !el2.readOnly) {
      el2._baseHooked = true;
      const st2 = document.getElementById(inpId2 + "-st");
      /* Uscendo dal campo si salva, solo se il valore e' cambiato. Campo vuoto = benchmark a mano
         cancellato: torna l'automatico, il piu' basso dei 12 mesi nel suo gruppo (D-098, D-142), ricalcolato.
         Se il valore mostrato veniva da un benchmark scritto in un'altra unita' (D-114) si cancella
         quello, se no ricomparirebbe. Il salvataggio rifa' la pagina e la scheda si riapre da sola
         coi numeri nuovi (D-134); l'esito si scrive accanto al campo della scheda riaperta. */
      el2.addEventListener("blur", function () {
        const v = el2.value.trim().replace(".", ",");
        if (v === String(baseVal || "").replace(".", ",")) return;
        if (st2) st2.textContent = "⌛";
        B.salva(!v && baseDa ? baseDa.k : baseK, v, function (ok) {
          aperta.msg = ok ? "✓ salvato" : "⚠ non salvato";
          if (st2) st2.textContent = aperta.msg;   // senza ridisegno (prezzo non valido, sola lettura)
        });
      });
      el2.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); el2.blur(); } });
    }
    /* Promemoria: toggle form + Aggiungi */
    const btnAdd    = document.getElementById(notaIdPfx + "-add");
    const formNota  = document.getElementById(notaIdPfx + "-form");
    const btnCancel = document.getElementById(notaIdPfx + "-cancel");
    if (btnAdd && formNota && !btnAdd._hooked) {
      btnAdd._hooked = true;
      btnAdd.addEventListener("click", function () {
        formNota.style.display = formNota.style.display === "none" ? "" : "none";
      });
    }
    if (btnCancel && formNota) {
      btnCancel.addEventListener("click", function () { formNota.style.display = "none"; });
    }
    /* Salva nuovo promemoria (aggiunge all'array) */
    const btnSaveNota = document.getElementById(notaIdPfx + "-save");
    if (btnSaveNota && !btnSaveNota._notaHooked) {
      btnSaveNota._notaHooked = true;
      const stNota = document.getElementById(notaIdPfx + "-st");
      btnSaveNota.addEventListener("click", function () {
        const obj = {
          prezzo:    (document.getElementById(notaIdPfx + "-p") || {}).value.trim(),
          unita:     (document.getElementById(notaIdPfx + "-u") || {}).value.trim() || umRif,
          fornitore: (document.getElementById(notaIdPfx + "-f") || {}).value.trim(),
          data:      (document.getElementById(notaIdPfx + "-d") || {}).value.trim(),
        };
        if (stNota) stNota.textContent = "\u231b";
        B.aggiungiNota(notaK, obj, function (ok) {
          if (stNota) {
            stNota.textContent = ok ? "\u2713 salvato" : "\u26a0 errore";
            if (ok) setTimeout(function () {
              if (stNota) stNota.textContent = "";
              /* Riapri pannello aggiornato */
              schedaArticolo(x, K, true);
            }, 600);
          }
        });
      });
    }
    /* Salva/elimina voci storico esistenti */
    const inner = K.inner;
    inner.querySelectorAll("[data-nota-save]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const i   = parseInt(btn.dataset.notaSave, 10);
        const rid = notaIdPfx + "-r" + i;
        const obj = {
          prezzo:    (document.getElementById(rid + "-p") || {}).value.trim(),
          unita:     (document.getElementById(rid + "-u") || {}).value.trim() || "KG",
          fornitore: (document.getElementById(rid + "-f") || {}).value.trim(),
          data:      (document.getElementById(rid + "-d") || {}).value.trim(),
        };
        const st = document.getElementById(rid + "-st");
        if (st) st.textContent = "\u231b";
        B.aggiornaNota(notaK, i, obj, function (ok) {
          if (st) {
            st.textContent = ok ? "\u2713" : "\u26a0";
            if (ok) setTimeout(function () { if (st) st.textContent = ""; }, 2000);
          }
        });
      });
    });
    inner.querySelectorAll("[data-nota-del]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const i = parseInt(btn.dataset.notaDel, 10);
        if (!confirm("Eliminare questa voce?")) return;
        B.rimuoviNota(notaK, i, function (ok) {
          if (ok) schedaArticolo(x, K, true);
        });
      });
    });
  }

  /* GRAFICO (D-133). Scala del tempo vera: due acquisti a un mese di distanza stanno piu' lontani
     di due a un giorno (prima ogni data aveva lo stesso passo). Linea a gradini: il prezzo pagato
     resta quello fino all'acquisto dopo, la diagonale inventava un calo graduale. Area fra il prezzo
     e il benchmark: sopra e' quanto si paga in piu', sotto in meno. Sull'asse a destra, come
     etichette dirette, l'ultimo prezzo, il benchmark e il punto sotto il puntatore: niente legenda
     (il tratteggio del benchmark e' nella sua striscia, massimo e minimo sono i riquadri, che
     passandoci sopra accendono il loro punto). Si apre disegnandosi da sinistra; con «riduci
     animazioni» del sistema compare fermo. */
  if (serie.length) requestAnimationFrame(function () {
    const canvas = document.getElementById(canId), tt = document.getElementById(canId + "-tt");
    const c = canvas && canvas.getContext("2d");
    if (!c) return;
    const n = serie.length, H = 232, pl = 10, pr = 70, pt = 14, pb = 28, ih = H - pt - pb;
    const FONT = "-apple-system,\"Segoe UI\",Inter,Roboto,sans-serif";
    const f3 = v => M.nfmt(v, 2, 2);
    const gg = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;
    const tg = serie.map(s => gg(s.d)), t0 = tg[0], t1 = tg[n - 1];
    let W = 600, iw = W - pl - pr, dpr = 1;
    const misura = function () {
      dpr = window.devicePixelRatio || 1;
      W = canvas.clientWidth || 600; iw = W - pl - pr;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); canvas.style.height = H + "px";
    };
    misura();

    /* Scala sugli estremi di ogni giorno, non sul punto: cosi' il massimo e il minimo
       della scheda stanno dentro il grafico anche quando non sono il punto del giorno. */
    let vmin = Infinity, vmax = -Infinity;
    for (const s of serie) { if (s.lo < vmin) vmin = s.lo; if (s.hi > vmax) vmax = s.hi; }
    if (baseRif) { const br = M.r2(baseRif); vmin = Math.min(vmin, br); vmax = Math.max(vmax, br); }
    /* serie (quasi) piatta: ±5% attorno al prezzo. Il vecchio ±0,50 € portava l'asse
       sotto zero su un prezzo di 0,30 €/PZ */
    if (vmax - vmin < 0.0004) {
      const c0 = (vmax + vmin) / 2, dd = Math.max(Math.abs(c0) * 0.05, 0.01);
      vmin = c0 - dd; vmax = c0 + dd;
    }
    /* Quattro o cinque intervalli a passo "tondo" (1, 2, 2,5 o 5 per una potenza di 10): con
       tacche equidistanti fra estremi qualsiasi, le etichette arrotondate andavano a salti
       irregolari (5,497 · 5,499 · 5,501 · 5,502). Vince il passo piu' piccolo che ci sta,
       cosi' la linea usa quasi tutta l'altezza. Il margine del 5% tiene i punti lontani dal
       bordo; il resto lo aggiunge l'arrotondamento. Ciclo limitato: non si pianta mai. */
    const pad = (vmax - vmin) * 0.05;
    const lo0 = Math.max(0, vmin - pad), hi0 = vmax + pad;
    let passo = 0, tacche = 4, dec = 2;
    for (let e = Math.floor(Math.log10((hi0 - lo0) / 5)), k = 0; !passo && k < 12; e++, k++) {
      for (const m of [1, 2, 2.5, 5]) {
        const s = m * Math.pow(10, e), a0 = Math.floor(lo0 / s + 1e-9) * s;
        const q = a0 + 4 * s >= hi0 - 1e-12 ? 4 : a0 + 5 * s >= hi0 - 1e-12 ? 5 : 0;
        if (q) {
          passo = s; tacche = q; vmin = a0;
          /* decimali dal passo: con prezzi tra 5,498 e 5,503 le cinque etichette a due
             decimali dicevano tutte "5,50" */
          dec = 2;
          break;
        }
      }
    }
    if (!passo) { passo = (hi0 - lo0) / 4; vmin = lo0; }
    vmax = vmin + tacche * passo;

    /* 12 px d'aria ai due capi: il primo e l'ultimo punto non toccano il bordo */
    const Xt = t => t1 === t0 ? pl + iw / 2 : pl + 12 + (t - t0) / (t1 - t0) * (iw - 24);
    const X = i => Xt(tg[i]);
    const Y = v => pt + ih - (v - vmin) / (vmax - vmin) * ih;

    /* Date sull'asse: a giorni (1, 2, 3, 7, 14) finche' ci stanno, poi a mesi (1, 2, 3, 6, 12)
       sul primo del mese; l'anno sul primo mese e su gennaio. */
    const MESI = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
    const GG = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"];
    const z2 = v => String(v).padStart(2, "0");
    const dm = t => { const d = new Date(t * 864e5); return z2(d.getUTCDate()) + "/" + z2(d.getUTCMonth() + 1); };
    const tacX = function () {
      const out = [], span = t1 - t0, max = Math.max(3, Math.floor(iw / 56));
      if (!span) return [{ t: t0, l: dm(t0) }];
      for (const g of [1, 2, 3, 7, 14]) if (span / g < max) {
        for (let t = t0; t <= t1 + 1e-9; t += g) out.push({ t, l: dm(t) });
        return out;
      }
      const a = new Date(t0 * 864e5), b = new Date(t1 * 864e5);
      const mesi = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
      const pm = [1, 2, 3, 6, 12].find(m => mesi / m < max) || 12;
      for (let k = 1; k <= mesi; k++) {
        const d = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + k, 1)), mm = d.getUTCMonth();
        if (mm % pm) continue;
        out.push({ t: d.getTime() / 864e5, l: MESI[mm] + (mm === 0 || !out.length ? " " + String(d.getUTCFullYear()).slice(2) : "") });
      }
      return out;
    };

    /* I colori vengono dal tema (cruscotto.html, --sa-*): al cambio di tema si rileggono */
    const colori = () => ({
      gr: M.colTema("--cv-griglia", "#232c37"), tx: M.colTema("--cv-testo", "#6b7885"),
      sup: M.colTema("--sa-bg", "#0f1724"), ink: M.colTema("--sa-ink", "#e6edf3"),
      ln: M.colTema("--sa-linea", "#f0883e"), lnTx: M.colTema("--sa-linea-tx", "#1b0d02"),
      bn: M.colTema("--sa-bench", "#60a5fa"), bnTx: M.colTema("--sa-bench-tx", "#06101d"),
      ok: M.colTema("--sa-sotto", "#34d399"),
    });
    let C = colori();
    const rgba = (hx, al) => {
      const m = /^#([0-9a-f]{6})$/i.exec(String(hx).trim());
      if (!m) return hx;
      const v = parseInt(m[1], 16);
      return "rgba(" + (v >> 16) + "," + (v >> 8 & 255) + "," + (v & 255) + "," + al + ")";
    };
    /* etichetta sull'asse destro, con la punta verso la linea */
    const pillola = function (y, txt, bg, fg) {
      c.font = "600 12px " + FONT;
      const x = W - pr + 8, w = Math.min(pr - 10, c.measureText(txt).width + 12), r = 5;
      c.beginPath();
      c.moveTo(x - 5, y); c.lineTo(x, y - 5); c.lineTo(x, y - 9 + r); c.arcTo(x, y - 9, x + r, y - 9, r);
      c.arcTo(x + w, y - 9, x + w, y + 9, r); c.arcTo(x + w, y + 9, x, y + 9, r); c.arcTo(x, y + 9, x, y + 5, r);
      c.lineTo(x, y + 5); c.closePath();
      c.fillStyle = bg; c.fill();
      c.fillStyle = fg; c.textAlign = "left"; c.textBaseline = "middle"; c.fillText(txt, x + 6, y + 0.5);
    };
    const linea = function () {
      c.beginPath();
      serie.forEach(function (s, i) {
        if (!i) c.moveTo(X(i), Y(s.p));
        else { c.lineTo(X(i), Y(serie[i - 1].p)); c.lineTo(X(i), Y(s.p)); }
      });
    };
    const estremi = px && !stessoPx(px.max.p, px.min.p)
      ? [px.max, px.min].map(q => serie.findIndex(s => s.d === q.d)).filter(i => i >= 0) : [];
    const lento = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    let a = lento || fermo ? 1 : 0, h = -1;

    const dipingi = function () {
      const e = 1 - Math.pow(1 - a, 3);                         // ease-out
      const vela = pl + (W - pl) * e;                           // fin dove la linea e' gia' disegnata
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, W, H);
      c.setLineDash([]); c.lineJoin = "round"; c.lineCap = "round";

      /* etichette dirette sull'asse: ultimo prezzo e benchmark, scostate se si toccano */
      const yU = Y(serie[n - 1].p), yB = baseRif ? Y(M.r2(baseRif)) : null;
      let pU = yU, pB = yB;
      if (pB != null && Math.abs(pU - pB) < 20) {
        const m = (pU + pB) / 2, s = pU <= pB ? -1 : 1;
        pU = m + s * 10; pB = m - s * 10;
      }

      /* griglia: filo sottile; valori a destra, tolti dove c'e' un'etichetta */
      c.font = "11.5px " + FONT; c.lineWidth = 1;
      for (let g = 0; g <= tacche; g++) {
        const v = vmin + passo * g, y = Math.round(Y(v)) + .5;
        c.strokeStyle = C.gr; c.beginPath(); c.moveTo(pl, y); c.lineTo(W - pr, y); c.stroke();
        if (Math.abs(y - pU) < 13 || (pB != null && Math.abs(y - pB) < 13)) continue;
        c.fillStyle = C.tx; c.textAlign = "left"; c.textBaseline = "middle";
        c.fillText(v.toLocaleString("it-IT", { minimumFractionDigits: dec, maximumFractionDigits: dec }), W - pr + 10, y);
      }
      /* date: centrate sul loro giorno, mai fuori dal disegno, mai una sull'altra */
      c.textBaseline = "top"; c.textAlign = "center"; c.fillStyle = C.tx;
      let fine = -Infinity;
      for (const tk of tacX()) {
        const w = c.measureText(tk.l).width, cx = Math.max(pl + w / 2, Math.min(W - pr - w / 2, Xt(tk.t)));
        if (cx - w / 2 < fine + 8) continue;
        c.fillText(tk.l, cx, pt + ih + 9);
        fine = cx + w / 2;
      }

      /* tutto cio' che e' prezzo si scopre da sinistra */
      c.save(); c.beginPath(); c.rect(0, 0, vela, H); c.clip();
      if (n > 1) {
        const yb = baseRif ? Y(M.r2(baseRif)) : pt + ih;
        const area = () => { linea(); c.lineTo(X(n - 1), yb); c.lineTo(X(0), yb); c.closePath(); };
        c.save(); c.beginPath(); c.rect(pl, 0, iw, yb); c.clip();
        let gr = c.createLinearGradient(0, pt, 0, yb);
        gr.addColorStop(0, rgba(C.ln, .26)); gr.addColorStop(1, rgba(C.ln, .03));
        area(); c.fillStyle = gr; c.fill(); c.restore();
        if (baseRif) {
          c.save(); c.beginPath(); c.rect(pl, yb, iw, H - yb); c.clip();
          gr = c.createLinearGradient(0, yb, 0, pt + ih);
          gr.addColorStop(0, rgba(C.ok, .03)); gr.addColorStop(1, rgba(C.ok, .22));
          area(); c.fillStyle = gr; c.fill(); c.restore();
        }
      }
      /* il prezzo di oggi prosegue, tenue, fino alla sua etichetta */
      c.strokeStyle = rgba(C.ln, .4); c.lineWidth = 1.5; c.setLineDash([2, 4]);
      c.beginPath(); c.moveTo(X(n - 1), yU); c.lineTo(W - pr + 2, yU); c.stroke(); c.setLineDash([]);
      if (n > 1) { linea(); c.strokeStyle = C.ln; c.lineWidth = 2; c.stroke(); }
      /* barretta del giorno: dalla riga piu' economica alla piu' cara */
      c.strokeStyle = rgba(C.ln, .55); c.lineWidth = 1.5;
      serie.forEach(function (s, i) {
        if (s.hi - s.lo < 1e-9) return;
        const cx = X(i), y1 = Y(s.hi), y2 = Y(s.lo);
        c.beginPath();
        c.moveTo(cx, y1); c.lineTo(cx, y2);
        c.moveTo(cx - 3.5, y1); c.lineTo(cx + 3.5, y1);
        c.moveTo(cx - 3.5, y2); c.lineTo(cx + 3.5, y2);
        c.stroke();
      });
      c.restore();

      /* benchmark: riferimento, c'e' da subito */
      if (baseRif) {
        c.strokeStyle = C.bn; c.lineWidth = 1.5; c.setLineDash([6, 5]);
        c.beginPath(); c.moveTo(pl, Math.round(yB) + .5); c.lineTo(W - pr + 2, Math.round(yB) + .5); c.stroke();
        c.setLineDash([]);
      }

      /* puntatore: filo verticale sulla data e guida verso l'asse */
      if (h >= 0) {
        const hx = Math.round(X(h)) + .5, hy = Y(serie[h].p);
        c.strokeStyle = rgba(C.ink, .3); c.lineWidth = 1;
        c.beginPath(); c.moveTo(hx, pt - 4); c.lineTo(hx, pt + ih); c.stroke();
        c.setLineDash([2, 3]); c.strokeStyle = rgba(C.ink, .22);
        c.beginPath(); c.moveTo(X(h), hy); c.lineTo(W - pr + 2, hy); c.stroke(); c.setLineDash([]);
      }

      /* massimo e minimo: un anello; i valori stanno nei riquadri sopra */
      c.strokeStyle = C.ln; c.lineWidth = 1.5;
      for (const i of estremi) {
        if (X(i) > vela) continue;
        c.beginPath(); c.arc(X(i), Y(serie[i].p), 8.5, 0, Math.PI * 2); c.stroke();
      }
      /* punti: compaiono col passaggio della linea, con un piccolo rimbalzo */
      const R0 = n > 80 ? 2.5 : n > 40 ? 3.2 : 4;
      serie.forEach(function (s, i) {
        const k = Math.max(0, Math.min(1, (vela - X(i)) / 26));
        if (!k) return;
        const b = 1 + 2.70158 * Math.pow(k - 1, 3) + 1.70158 * Math.pow(k - 1, 2);
        const cx = X(i), cy = Y(s.p), su = i === h;
        if (su) { c.beginPath(); c.arc(cx, cy, 12, 0, Math.PI * 2); c.fillStyle = rgba(C.ln, .2); c.fill(); }
        c.beginPath(); c.arc(cx, cy, (su ? 5.5 : R0) * b, 0, Math.PI * 2);
        c.fillStyle = C.ln; c.fill();
        c.strokeStyle = C.sup; c.lineWidth = 2; c.stroke();
      });

      /* etichette sull'asse: entrano a fine corsa */
      c.globalAlpha = Math.max(0, Math.min(1, (e - .7) / .3));
      if (pB != null) pillola(pB, f3(baseRif), C.bn, C.bnTx);
      pillola(pU, f3(serie[n - 1].p), C.ln, C.lnTx);
      if (h >= 0 && h !== n - 1) pillola(Y(serie[h].p), f3(serie[h].p), C.ink, C.sup);
      c.globalAlpha = 1;
    };

    if (a < 1) {
      let t00 = 0;
      const corsa = function (ts) {
        if (!canvas.isConnected) return;
        if (!t00) t00 = ts;
        a = Math.min(1, (ts - t00) / 750);
        dipingi();
        if (a < 1) requestAnimationFrame(corsa);
      };
      requestAnimationFrame(corsa);
    }
    dipingi();
    /* Al cambio di tema la testata richiama canvas.__ridisegna: colori nuovi, stessa scheda */
    canvas.__ridisegna = function () { if (canvas.isConnected && canvas.clientWidth) { C = colori(); dipingi(); } };
    /* la finestra cambia larghezza: si rimisura (nessuna nuova corsa) */
    if (typeof ResizeObserver !== "undefined") {
      let w0 = canvas.clientWidth;
      const ro = new ResizeObserver(function () {
        if (!canvas.isConnected) { ro.disconnect(); return; }
        if (canvas.clientWidth && canvas.clientWidth !== w0) { w0 = canvas.clientWidth; misura(); dipingi(); }
      });
      ro.observe(canvas);
    }

    /* Il riquadro sotto il puntatore: il prezzo prima, poi giorno, scarto sul benchmark, variazione
       dall'acquisto prima, righe del giorno e fornitori. Sopra il punto (la linea a gradini corre
       orizzontale: a fianco la coprirebbe), sotto se in alto non c'e' posto. */
    const mostra = function () {
      if (!tt) return;
      if (h < 0) { tt.classList.remove("on"); return; }
      const s = serie[h], prima = h ? serie[h - 1] : null;
      const gs = GG[new Date(s.d + "T12:00:00").getDay()];
      const estr = estremi.length ? (s.d === px.max.d ? " · massimo" : s.d === px.min.d ? " · minimo" : "") : "";
      const dv = prima ? (s.p - prima.p) / prima.p * 100 : 0;
      tt.innerHTML = "<div class='sa-tt-v'><b>" + f3(s.p) + " €" + umPx + "</b>" + scarto(s.p) + "</div>"
        + "<div>" + gs + " " + esc(dIT(s.d)) + estr + "</div>"
        + (prima
          ? (stessoPx(s.p, prima.p) || Math.round(Math.abs(dv) * 10) === 0
            ? "<div class='fl'>= 0,0% dal " + esc(dIT(prima.d).slice(0, 5)) + "</div>"
            : "<div class='" + (dv > 0 ? "dn" : "up") + "'>" + (dv > 0 ? "▲ +" : "▼ −")
              + num(Math.abs(dv), 1) + "% dal " + esc(dIT(prima.d).slice(0, 5)) + "</div>") : "")
        + (s.n > 1 ? "<div>" + s.n + " righe" + (s.hi - s.lo > 1e-9
            ? ": da " + f3(s.lo) + " a " + f3(s.hi) + " €" : ", stesso prezzo") + "</div>" : "")
        + (piuForn ? "<div>" + s.forn.map(esc).join(", ") + "</div>" : "")
        + "<div class='sa-tt-h'>clic: le fatture del giorno</div>";
      tt.classList.add("on");
      const cx = X(h), cy = Y(s.p), tw = tt.offsetWidth || 160, th = tt.offsetHeight || 70;
      const su = Math.min(cy, Y(s.hi)) - 16 - th, giu = Math.max(cy, Y(s.lo)) + 16;
      tt.style.left = Math.max(0, Math.min(W - tw, cx - tw / 2)) + "px";
      tt.style.top = (su >= 0 || giu + th > H ? Math.max(0, su) : giu) + "px";
    };
    const accendi = function (i) {
      if (i === h) return;
      h = i;
      if (a >= 1) dipingi();
      mostra();
    };
    /* la data piu' vicina al puntatore, ovunque sul disegno; -1 fuori */
    const vicino = function (e) {
      const mx = e.clientX - canvas.getBoundingClientRect().left;
      if (mx < pl - 8 || mx > W - pr + 8) return -1;
      let best = -1, bd = Infinity;
      for (let i = 0; i < n; i++) { const d = Math.abs(X(i) - mx); if (d < bd) { bd = d; best = i; } }
      return best;
    };

    /* Clic su un punto (D-075): apre l'elenco delle fatture sotto il grafico ed evidenzia
       quelle di quel giorno. Sul telefono il tocco e' l'unico modo di arrivarci.
       Una classe e non lo sfondo della riga (09/10, «evidenziare sempre tutte le righe»): le
       righe pari hanno lo sfondo sulle celle, che copriva quello della riga, e se ne
       accendeva una si' e una no. */
    const fatture = function (i) {
      const box = document.getElementById(canId + "-ff");
      if (i < 0 || !box) return;
      box.open = true;
      let primo = null;
      box.querySelectorAll("[data-ff-d]").forEach(function (tr) {
        const si = tr.getAttribute("data-ff-d") === serie[i].d;
        tr.classList.toggle("ff-evid", si);
        if (si && !primo) primo = tr;
      });
      if (primo && primo.scrollIntoView) primo.scrollIntoView({ block: "nearest", behavior: lento ? "auto" : "smooth" });
    };
    canvas.addEventListener("mousemove", function (e) { accendi(vicino(e)); });
    canvas.addEventListener("mouseleave", function () { accendi(-1); });
    canvas.addEventListener("pointerdown", function (e) { if (e.pointerType && e.pointerType !== "mouse") accendi(vicino(e)); });
    canvas.addEventListener("click", function (e) { fatture(vicino(e)); });
    /* da tastiera: frecce fra le date, Invio per le fatture */
    canvas.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        accendi(h < 0 ? n - 1 : Math.max(0, Math.min(n - 1, h + (e.key === "ArrowRight" ? 1 : -1))));
      } else if (e.key === "Enter" && h >= 0) { e.preventDefault(); fatture(h); }
    });
    canvas.addEventListener("blur", function () { accendi(-1); });
    /* i riquadri di ultimo, minimo e massimo accendono il loro punto */
    K.inner.querySelectorAll("[data-sa-pt]").forEach(function (el) {
      const q = el.dataset.saPt === "min" ? px.min : el.dataset.saPt === "max" ? px.max : px.ult;
      const i = serie.findIndex(s => s.d === q.d);
      if (i < 0) return;
      el.addEventListener("mouseenter", function () { accendi(i); });
      el.addEventListener("mouseleave", function () { accendi(-1); });
    });
  });
}
/* L'overlay della scheda: lo stesso markup in Articoli e fuori. Pannello pieno (D-133): col vetro
   del tema scuro la pagina sotto si leggeva attraverso la scheda, sopra il grafico. */
const modaleScheda = id => "<div id='" + id + "' class='sa-ov' style='display:none'>"
  + "<div id='" + id + "-inner' class='sa-pan' role='dialog' aria-modal='true'></div></div>";
/* Fuori da Articoli la scheda ha un overlay suo, attaccato al body una volta sola. */
let _ctxScheda = null;
/* LA SCHEDA RESTA APERTA (D-134). Salvare un benchmark, cambiare il periodo o l'unita' di misura rifa'
   la pagina (render() in views2.js): Articoli si ricostruisce e con lei la sua finestra, che spariva
   («la finestra si chiude»). Alla fine di ogni render() si riapre la scheda che era aperta, sullo
   stesso articolo coi numeri del periodo nuovo, allo stesso punto e senza animazioni. Si chiude solo
   con la ✕ (o con Esc). Se nel periodo nuovo l'articolo non e' stato comprato, la scheda resta, coi
   prezzi vuoti e il benchmark: e' la risposta giusta, non un errore. */
let _aperta = null;
window.MEDUZA_RIAPRI_SCHEDA = function () {
  const a = _aperta;
  if (!a) return;
  /* chiusa da un'altra strada (la ricerca di Articoli la chiude scrivendo): non si riapre */
  if (a.K.res.style.display !== "block") { _aperta = null; return; }
  const x2 = trovaArticolo(a.q, a.q.ampio);
  if (!x2 && (!categoriaVisibile(a.x.cat, a.x.macro) || (a.x.rr || []).some(r => !rigaVisibileArticoli(r)))) { a.K.chiudi(); _aperta = null; return; }
  let K2 = a.K;
  if (!a.K.res.isConnected) { a.K.chiudi(); K2 = contestoScheda(); }
  schedaArticolo(x2 || senzaAcquisti(a.x), K2, true);
  K2.res.scrollTop = a.y;
  const st = a.msg && K2.inner.querySelector(a.msgSel || ".sa-bn-st");
  a.msgSel = null;
  if (st) {
    st.textContent = a.msg;
    setTimeout(function () { if (st.textContent === a.msg) st.textContent = ""; }, 2500);
  }
};
/* Per la sincronia (src/sync.js, D-282): la scheda articolo aperta non deve fermare l'aggiornamento live (si riapre da sola coi dati nuovi), a meno
   che dentro ci sia qualcosa di non salvato. OV = il suo contenitore (se visibile), SPORCA = null senza scheda aperta, altrimenti true/false. */
window.MEDUZA_SCHEDA_OV = function () {
  const a = _aperta;
  return a && a.K && a.K.res && a.K.res.isConnected && a.K.res.style.display === "block" ? a.K.res : null;
};
window.MEDUZA_SCHEDA_SPORCA = function () {
  const ov = window.MEDUZA_SCHEDA_OV();
  if (!ov) return null;
  const inn = _aperta.K.inner;
  for (const el of inn.querySelectorAll("input[type=text], input:not([type]), textarea")) if (el.value !== el.defaultValue) return true;
  for (const el of inn.querySelectorAll("select")) {
    if (!el.options.length || el.selectedIndex < 0) continue;      // tendina vuota o senza scelta: non c'e' niente di scritto
    const o0 = Array.prototype.findIndex.call(el.options, o => o.defaultSelected);
    if (el.selectedIndex !== (o0 < 0 ? 0 : o0)) return true;
  }
  for (const f of inn.querySelectorAll("[id$='-form']")) if (f.style.display !== "none") return true;          // modulo del promemoria aperto
  if (inn.querySelector("[data-bsc-host]:not([hidden])")) return true;                                          // scelta del prodotto-benchmark in corso
  if (inn.querySelector("[data-omaggio-form]:not([hidden]), [data-mc='omaggi'][aria-busy]")) return true;
  return false;
};
function contestoScheda() {
  if (_ctxScheda && _ctxScheda.res.isConnected) return _ctxScheda;
  const id = "mdz-scheda-art";
  document.body.insertAdjacentHTML("beforeend", modaleScheda(id));
  const res = document.getElementById(id);
  const chiudi = function () {
    res.style.display = "none";
    document.body.style.overflow = "";
    document.documentElement.classList.remove("mdz-scheda");
    if (res._escHandler) { document.removeEventListener("keydown", res._escHandler); res._escHandler = null; }
  };
  return (_ctxScheda = { res, inner: document.getElementById(id + "-inner"), id, chiudi });
}
/* Apre la scheda di un articolo da fuori: { prodotto, fornitore, unita } (il nome e' quello della
   referenza, come in Articoli). L'albero del periodo viene dalla memoria di merceoAgg (D-116), che
   segue zone, unita' e pesi scritti a mano; l'indice e' una passata sulle referenze. false =
   l'articolo nel periodo non c'e'. `trovaArticolo` la usa anche la scheda, per aprire la riga del
   minimo al posto di se stessa (D-133). */
const senzaAcquisti = x => ({ ...x, _ampio: null, tot: 0, qty: 0, ncN: 0, ncTot: 0, ncQty: 0, rr: [], righeAll: [], prezzi: [], escluse: [] });
function trovaArticolo(q, ampio) {
  if (!q || !q.prodotto) return null;
  /* spazi e a-capo ripiegati: il nome passato da un attributo HTML non ha gli stessi a-capo di quello in fattura */
  const N = v => String(v == null ? "" : v).replace(/\s+/g, " ").trim().toUpperCase();
  const F = v => String(v == null ? "" : v).replace(/\s+/g, " ").trim();
  const del = r => (r.fornitori || []).some(f => F(f) === F(q.fornitore));
  const cerca = w => {
    const ind = indiceArticoli(macroArticoli(categorieArticoli(w)));
    return ind.find(r => N(r.nome) === N(q.prodotto) && del(r) && M.umNorm(r.unita) === M.umNorm(q.unita))
      || ind.find(r => N(r.nome) === N(q.prodotto) && del(r))
      || ind.find(r => N(r.nome) === N(q.prodotto)) || null;
  };
  const R = M.range(0), x = cerca(R);
  if (x || !ampio) return x;
  /* D-180: il benchmark e' il minimo degli ULTIMI 12 MESI (D-142), e il prodotto che lo fa puo' non essere stato comprato nel
     periodo scelto: «a volte clico e non si apre». Allora la scheda si apre sui 12 mesi del benchmark, e lo dice. */
  const w = M.benchFin(R);
  const x2 = w.from < R.from ? cerca(w) : null;
  const storico = x2 || (omaggiTutti().some(o => o.data >= R.from && o.data <= R.to) ? cerca({ from: "0000-01-01", to: "9999-12-31" }) : null);
  if (storico && omaggiScheda(storico, R).periodo.length) return senzaAcquisti(storico);
  if (x2) x2._ampio = w;
  return x2;
}
window.MEDUZA_APRI_ARTICOLO = function (q) {
  const x = trovaArticolo(q, true);
  if (!x) return false;
  schedaArticolo(x, contestoScheda());
  return true;
};

/* Le fatture dietro il grafico di un articolo (D-075): una riga per acquisto, le STESSE righe
   dei quattro prezzi e dei punti (stesso periodo, stessa unita', resi e omaggi fuori). Ogni riga
   apre la fattura originale con la descrizione evidenziata: e' il modo di verificare un numero
   del cruscotto sul documento, non sulla nostra copia. Richiusa di default, come gli altri
   dettagli: un articolo comprato ogni settimana per cinque anni sono centinaia di righe. */
function fattureArticolo(px, umPx, canId, puoEsc, righeSenzaPrezzo) {
  /* senza prezzi per unita' (quantita' zero o mancante) le fatture si elencano lo stesso, con «n/d» al posto del prezzo */
  const rr = px && px.righe ? px.righe.slice() : (righeSenzaPrezzo || []).slice();
  if (!rr.length) return "";
  rr.sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0)
    || String(a.fornitore).localeCompare(String(b.fornitore)));
  const nFatt = new Set(rr.map(r => r.sdi || r.num || r.data + r.fornitore)).size;
  const f3 = v => M.nfmt(v, 2, 2);
  /* «Escludi» (D-154): toglie dai prezzi tutta la fattura; il pulsante apre la conferma, con il motivo, sopra la scheda */
  const escl = r => puoEsc && r.sdi != null ? " <button type='button' class='sa-btn sa-esc' data-esc-sdi='" + escA(String(r.sdi))
    + "' data-esc-lab='" + escA("n. " + (r.num || "n/d") + " del " + dIT(r.data) + " · " + (r.fornitore || "fornitore n/d"))
    + "' title='Toglie questa fattura dal calcolo dei prezzi (minimo, massimo, medio, benchmark, grafici): la spesa resta'>Fattura</button>" : "";
  /* «Solo riga» (D-175): toglie questa riga e lascia la fattura, utile se la stessa fattura ha lo stesso articolo anche a prezzo giusto */
  const esclR = r => puoEsc && window.RIGA_ESCLUSE_OK !== false && r.sdi != null ? " <button type='button' class='sa-btn sa-esc' data-esc-riga='" + escA(String(r.sdi))
    + "' data-esc-desc='" + escA(r.descrizione || r.prodotto || "") + "' data-esc-cent='" + Math.round(Math.abs(r.totale) * 100)
    + "' data-esc-lab='" + escA("n. " + (r.num || "n/d") + " del " + dIT(r.data) + " · " + (r.fornitore || "fornitore n/d")
      + " · " + (r.descrizione || r.prodotto || "") + " (" + M.nfmt(M.prezzoUnit(r), 2, 2) + " €/" + (r.unita || "") + ")")
    + "' title='Toglie dai prezzi solo questa riga: le altre righe della fattura restano'>Solo riga</button>" : "";
  /* niente «Apri»: la fattura si apre col clic su tutta la riga (vedi `rowAttr` sotto) */
  const apri = r => esclR(r) + escl(r);
  return "<details id='" + canId + "-ff' class='dt' style='margin-top:10px'>"
    + "<summary>Fatture di questo articolo nel periodo · " + num(rr.length)
    + (rr.length === 1 ? " acquisto" : " acquisti") + " su " + num(nFatt) + (nFatt === 1 ? " fattura" : " fatture")
    + "</summary><div class='dtb'>"
    + "<div class='sd' style='margin:0 0 6px'>Clic su una riga: apre la fattura originale, con la riga evidenziata.</div>"
    + tbl(["Data", "Fornitore", "Fattura", "Q.tà", "Prezzo €" + umPx, "Escludi"],
        rr.map(r => ({
          /* tutta la riga apre la fattura (come il 📄), tranne i pulsanti: «Escludi» non la apre */
          rowAttr: "data-ff-d='" + esc(String(r.data)) + "'" + (r.sdi && M.urlFattura
            ? " data-ff-url='" + escA(M.urlFattura(r.sdi, r.descrizione || r.prodotto)) + "' title='Clic sulla riga: apre la fattura originale'" : ""),
          _cls: r.sdi && M.urlFattura ? "ff-click" : undefined,
          c: [
            "<span class='p' style='white-space:nowrap'>" + esc(dIT(r.data)) + "</span>",
            "<span class='p' title='" + escA(r.fornitore || "") + "'>" + esc(r.fornitore || "") + "</span>",
            "<span class='p sm'>" + esc(r.num || "n/d") + "</span>",
            /* passata in KG col peso (D-114), o in un'altra unita' scelta a mano (D-136): sotto, com'era in fattura */
            num(r.qty, 2) + (r.umConv !== undefined ? "<div class='p sm' style='white-space:nowrap'>" + num(r.qtyFatt, 2) + " "
              + esc(M.umNorm(r.umConv)) + " × " + esc(M.convTxt(r.kgU, r.unita)) + "</div>" : ""),
            "<b>" + (isFinite(M.prezzoUnit(r)) && M.prezzoUnit(r) > 0 ? f3(M.prezzoUnit(r)) : "n/d") + "</b>",
            isFinite(M.prezzoUnit(r)) && M.prezzoUnit(r) > 0 ? apri(r) : ""] })), "ff-tab")
    + "</div></details>";
}

/* LE NOTE DI CREDITO DI UN ARTICOLO, in una sezione loro (Walter, 29/10: «note di credito per il prodotto va messo in una sezione
   dedicata come la lista delle fatture»). Stessa forma di `fattureArticolo`: richiusa di default, una riga per documento, il clic sulla
   riga apre l'originale con la riga evidenziata. Sono le righe con segno meno (note di credito e resi) del periodo, con la stessa
   quantita' e lo stesso importo che sono stati tolti dal netto: il totale nell'intestazione dice quanto pesano. */
function noteCreditoArticolo(x, um, canId) {
  const nc = (x.righeAll || []).filter(r => r.nc || r.totale < 0)
    .sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0) || String(a.fornitore).localeCompare(String(b.fornitore)));
  if (!nc.length) return "";
  const totale = nc.reduce((t, r) => t + r.totale, 0), qty = nc.reduce((t, r) => t + r.qty, 0);
  const u = um ? " " + um : "";
  const nDoc = new Set(nc.map(r => r.sdi || r.num || r.data + r.fornitore)).size;
  return "<details id='" + canId + "-nc' class='dt' style='margin-top:10px'>"
    + "<summary>Note di credito di questo articolo nel periodo · " + num(nDoc) + (nDoc === 1 ? " documento" : " documenti")
    + " · " + num(qty, 2) + u + " · " + num(totale, 2) + " €</summary><div class='dtb'>"
    + "<div class='sd' style='margin:0 0 6px'>Clic su una riga: apre la nota di credito originale, con la riga evidenziata.</div>"
    + tbl(["Data", "Fornitore", "Nota", "Q.tà", "Importo €"],
        nc.map(r => ({
          rowAttr: r.sdi && M.urlFattura
            ? "data-ff-url='" + escA(M.urlFattura(r.sdi, r.descrizione || r.prodotto)) + "' title='Clic sulla riga: apre la nota di credito originale'" : "",
          _cls: r.sdi && M.urlFattura ? "ff-click" : undefined,
          c: [
            "<span class='p' style='white-space:nowrap'>" + esc(dIT(r.data)) + "</span>",
            "<span class='p' title='" + escA(r.fornitore || "") + "'>" + esc(r.fornitore || "") + "</span>",
            "<span class='p sm'>" + esc(r.num || "n/d") + "</span>",
            num(r.qty, 2),
            "<b>" + num(r.totale, 2) + "</b>"] })), "ff-tab nc-tab")
    + "</div></details>";
}

/* LE FATTURE ESCLUSE DAI PREZZI (D-154), nella scheda dell'articolo: la barra di conferma con il motivo (si apre dal
   «Escludi» di una riga) e l'elenco di quelle gia' escluse con «Rimetti». Sta fuori da `fattureArticolo`: se TUTTE le
   righe dell'articolo sono escluse non resta nessun prezzo e quell'elenco non c'e', ma le fatture si devono poter rimettere. */
function escluseArticolo(x, puoEsc, manca) {
  const ee = (x.escluse || []).slice().sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0));
  /* una riga per fattura, non per riga di fattura */
  const viste = new Set(), fa = [], ri = [];
  for (const r of ee) {
    if (M.fatturaEsclusa(r.sdi) === null) { ri.push(r); continue; }     // esclusa da sola, la fattura no (D-175)
    const k = String(r.sdi); if (viste.has(k)) continue; viste.add(k); fa.push(r);
  }
  if (!puoEsc && !manca && !fa.length && !ri.length) return "";
  const nota = manca ? "<div class='sa-nota'>⚠️ «Escludi» non è ancora disponibile: manca la tabella sul database (la crea l’aggiornamento dal Pi).</div>" : "";
  const barra = puoEsc ? "<div class='sa-esc-bar' data-esc-bar hidden>"
    + "<div data-esc-chi></div>"
    + "<div class='sa-esc-r'><input type='text' data-esc-motivo maxlength='300' placeholder='Motivo (facoltativo): es. prezzo battuto male'"
    + " aria-label='Motivo'><button type='button' class='sa-btn on' data-esc-ok>Escludi dai prezzi</button>"
    + "<button type='button' class='sa-btn' data-esc-no>Annulla</button></div>"
    + "<div class='sa-nota' style='margin:6px 0 0' data-esc-nota>Vale per tutti gli articoli di quella fattura e per tutti i dispositivi. "
    + "La spesa e le quantità restano nei totali; si può rimettere in ogni momento da qui.</div></div>" : "";
  const elencoR = ri.length ? "<details class='dt sa-esc-l' open style='margin-top:10px'><summary>Righe escluse dai prezzi · " + num(ri.length)
    + (ri.length === 1 ? " riga" : " righe") + "</summary><div class='dtb'>"
    + tbl(["Data", "Fornitore", "Fattura", "Prezzo €", "Motivo", ""], ri.map(r => {
        const mot = M.motivoRigaEsclusa(r);
        return { c: [
          "<span class='p' style='white-space:nowrap'>" + esc(dIT(r.data)) + "</span>",
          "<span class='p'>" + esc(r.fornitore || "") + "</span>",
          "<span class='p sm'>" + esc(r.num || "n/d") + "</span>",
          "<b>" + M.nfmt(M.prezzoUnit(r), 2, 2) + "</b>",
          mot ? esc(mot) : "<span class='fl'>—</span>",
          (M.linkFattura ? M.linkFattura(r.sdi, r.descrizione || r.prodotto) : "")
            + (puoEsc ? " <button type='button' class='sa-btn sa-esc' data-esc-riga-torna='" + escA(String(r.sdi)) + "'"
              + " data-esc-desc='" + escA(r.descrizione || r.prodotto || "") + "' data-esc-cent='" + Math.round(Math.abs(r.totale) * 100) + "'"
              + " title='Rimette questa riga nel calcolo dei prezzi'>Rimetti</button>" : "")] };
      })) + "</div></details>" : "";
  const elenco = fa.length ? "<details class='dt sa-esc-l' open style='margin-top:10px'><summary>Escluse dai prezzi · " + num(fa.length)
    + (fa.length === 1 ? " fattura" : " fatture") + "</summary><div class='dtb'>"
    + tbl(["Data", "Fornitore", "Fattura", "Motivo", ""], fa.map(r => {
        const mot = M.fatturaEsclusa(r.sdi);
        return { c: [
          "<span class='p' style='white-space:nowrap'>" + esc(dIT(r.data)) + "</span>",
          "<span class='p'>" + esc(r.fornitore || "") + "</span>",
          "<span class='p sm'>" + esc(r.num || "n/d") + "</span>",
          mot ? esc(mot) : "<span class='fl'>—</span>",
          (M.linkFattura ? M.linkFattura(r.sdi, r.descrizione || r.prodotto) : "")
            + (puoEsc ? " <button type='button' class='sa-btn sa-esc' data-esc-torna='" + escA(String(r.sdi)) + "'"
              + " title='Rimette questa fattura nel calcolo dei prezzi'>Rimetti</button>" : "")] };
      })) + "</div></details>" : "";
  return "<div class='sa-esc-w'>" + nota + barra + elenco + elencoR + (puoEsc ? "<span class='p sm' data-esc-msg></span>" : "") + "</div>";
}
function agganciaEscluse(K, aperta) {
  const bar = K.inner.querySelector("[data-esc-bar]");
  const msg = K.inner.querySelector("[data-esc-msg]");
  const dillo = t => { if (msg) msg.textContent = t; };
  const SEL = "[data-esc-sdi],[data-esc-riga],[data-esc-torna],[data-esc-riga-torna],[data-esc-ok],[data-esc-no]";
  function manda(voci, fatto, riga) {
    if (!PUO_BASE) { dillo("sola lettura per il tuo livello"); return; }
    K.inner.querySelectorAll(SEL).forEach(e => { e.disabled = true; });
    dillo("salvo…");
    fetch("/api/prezzi_base", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(riga ? { riga_escluse: voci } : { fatt_escluse: voci }) })
      .then(function (r) {
        if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
        return r.json().then(function (j) { return { ok: r.ok && j && j.ok, j: j }; });
      }).then(function (e) {
        if (!e.ok) throw new Error((e.j && e.j.errore) || "salvataggio non riuscito");
        if (riga) M.righeEscluseScritte(e.j.scritto); else M.fattureEscluseScritte(e.j.scritto);
        if (aperta) { aperta.msg = fatto; aperta.msgSel = "[data-esc-msg]"; }
        window.MEDUZA_RENDER();
      }).catch(function (err) {
        K.inner.querySelectorAll(SEL).forEach(e => { e.disabled = false; });
        dillo("⚠ non salvato: " + (err && err.message ? err.message : "errore"));
      });
  }
  let sdi = null, rigaSel = null;
  K.inner.querySelectorAll("[data-esc-sdi],[data-esc-riga]").forEach(function (b) {
    b.onclick = function (ev) {
      if (ev) ev.stopPropagation();
      if (!bar) return;
      const solaRiga = b.dataset.escRiga != null;
      sdi = solaRiga ? b.dataset.escRiga : b.dataset.escSdi;
      rigaSel = solaRiga ? { descrizione: b.dataset.escDesc, cent: Number(b.dataset.escCent) } : null;
      bar.querySelector("[data-esc-chi]").textContent = (solaRiga ? "Escludere dai prezzi solo la riga: " : "Escludere dai prezzi la fattura ") + b.dataset.escLab + "?";
      const nt = bar.querySelector("[data-esc-nota]");
      if (nt) nt.textContent = solaRiga
        ? "Vale solo per questa riga: le altre righe della fattura restano nei prezzi. La spesa e le quantità restano nei totali; si può rimettere in ogni momento da qui."
        : "Vale per tutti gli articoli di quella fattura e per tutti i dispositivi. La spesa e le quantità restano nei totali; si può rimettere in ogni momento da qui.";
      bar.hidden = false;
      const i = bar.querySelector("[data-esc-motivo]");
      i.value = "";
      if (bar.scrollIntoView) bar.scrollIntoView({ block: "nearest" });
      i.focus();
    };
  });
  if (bar) {
    bar.querySelector("[data-esc-no]").onclick = function () { bar.hidden = true; sdi = null; rigaSel = null; };
    const ok = function () {
      if (sdi == null) return;
      const motivo = bar.querySelector("[data-esc-motivo]").value;
      if (rigaSel) manda([{ sdi: sdi, descrizione: rigaSel.descrizione, cent: rigaSel.cent, esclusa: true, motivo: motivo }], "✓ riga esclusa dai prezzi", true);
      else manda([{ sdi: sdi, esclusa: true, motivo: motivo }], "✓ fattura esclusa dai prezzi");
    };
    bar.querySelector("[data-esc-ok]").onclick = ok;
    bar.querySelector("[data-esc-motivo]").addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); ok(); }
      if (e.key === "Escape") { e.stopPropagation(); bar.hidden = true; sdi = null; rigaSel = null; }
    });
  }
  K.inner.querySelectorAll("[data-esc-torna]").forEach(function (b) {
    b.onclick = function () { manda([{ sdi: b.dataset.escTorna, esclusa: false }], "✓ fattura rimessa nei prezzi"); };
  });
  K.inner.querySelectorAll("[data-esc-riga-torna]").forEach(function (b) {
    b.onclick = function () {
      manda([{ sdi: b.dataset.escRigaTorna, descrizione: b.dataset.escDesc, cent: Number(b.dataset.escCent), esclusa: false }], "✓ riga rimessa nei prezzi", true);
    };
  });
}

/* Quantita' di una riga dell'albero (D-089): «quanti polpi ho comprato» e' una quantita'.
   Per unita' di misura, mai sommate fra loro; oltre tre unita' si dice che ce ne sono altre,
   invece di tacerle. Stringa vuota se la riga non ha quantita'. */
function qtaTxt(qta) {
  if (!qta || !qta.length) return "";
  /* sotto l'unita' una quantita' non nulla non si arrotonda a «0»: 0,04 KG resta 0,04 */
  const f = q => (q.n !== 0 && Math.abs(q.n) < 1 ? M.nfmt(q.n, 0, 2) : M.nfmt(q.n, 0, 1)) + " "
    + (q.unita === M.UM_ND ? "senza unità" : q.unita.toLowerCase());
  return esc(qta.slice(0, 3).map(f).join(" + ") + (qta.length > 3 ? " + altre unità" : ""));
}
/* Le cifre di una riga dell'albero, tutte insieme in fondo alla riga (09/10, richiesta del
   cliente): quantita' per unita', spesa del periodo, percentuale del livello in cui la voce sta.
   Prima la quantita' stava a sinistra accanto al nome e spesa e percentuale a destra, con il
   numero di righe di fattura e di sottocategorie, che non servivano. Colonne di larghezza fissa
   (cruscotto.html, .mt-v): i bordi destri dei livelli coincidono, quindi le cifre si leggono in
   colonna anche fra livelli diversi. */
/* D-129: senza «Totali per categoria» le tre cifre sono «•••» (le colonne restano dove sono) */
/* `qHtml` (D-154): al posto della quantita' un testo gia' pronto. La macro non ha piu' una quantita' («15.831 kg +
   8.060 pz + 2.614 unita' + altre» sommava merci che non si sommano, richiesta del cliente): al suo posto il segno
   dei prezzi sul periodo precedente. La colonna resta, cosi' le cifre delle righe sotto non si spostano. */
function cifreMt(qta, tot, parte, di, qHtml) {
  /* senza «Totali per categoria» (D-129) il segno dei prezzi non c'e' nemmeno lui: nasce dalle spese di categoria */
  if (!M.VEDE_TOT) return "<span class='mt-v'><span class='mt-q'></span><span class='mt-e'>" + M.TOT_MASCHERA
    + "</span><span class='mt-p'></span></span>";
  return "<span class='mt-v'><span class='mt-q'>" + (qHtml != null ? qHtml : qtaTxt(qta)) + "</span>"
    + "<span class='mt-e'><b>" + eur(tot) + "</b></span>"
    + "<span class='mt-p'>" + pct(parte ? tot / parte * 100 : null) + " " + di + "</span></span>";
}

/* Tabella referenze compatta: solo Referenza + Base €.
   Qtà, Spesa e Prezzo medio compaiono nel pannello di dettaglio aperto al click.
   Il data-ref-k viene usato da agganciaRefClick per aprire il pannello. */
/* \`zc\` (facoltativo, D-102): la zona in cui la tabella sta, { z, g, s, c, coppie }. In «Categoria non
   riconosciuta» ogni articolo ha accanto al nome la tendina delle zone del gruppo; nelle altre zone
   ce l'hanno solo gli articoli assegnati a mano, per cambiarla o toglierla. Ogni tendina porta
   l'indice della sua voce in \`coppie\`, non il testo: descrizioni con apostrofi non passano da un
   attributo. */
function selZona(x, zc) {
  if (!zc || !zc.g.zoneAmmesse.length) return "";
  const { z, g, s, c, coppie } = zc;
  const righe = [];
  for (const [forn, descs] of Object.entries(x.descForn || {})) for (const d of descs) righe.push({ descrizione: d, fornitore: forn });
  if (!righe.length) return "";
  const aMano = righe.some(r => M.zonaManuale(g.k, r.descrizione, r.fornitore));
  /* «Altro» (D-143, i gamberi senza zona scritta) si assegna come «non riconosciuta» */
  const daDare = z.nd || (z.altro && !aMano);
  if (!daDare && !aMano) return "";
  const i = coppie.length;
  coppie.push({ gruppo: g.k, righe, cat: c.k, sub: s.k, zona: z.k, torna: g.zonaTorna });
  const opz = (daDare ? "<option value=''>🔹 Assegna il sottogruppo…</option>" : "")
    + g.zoneAmmesse.map(k => "<option value='" + escA(k) + "'" + (!daDare && k === z.k ? " selected" : "") + ">"
      + esc(k) + "</option>").join("")
    + (daDare ? "" : "<option value='" + ZONA_TOGLI + "'>Togli: torna in «" + esc(g.zonaTorna || M.ZONA_ND || "") + "»</option>");
  return " <span style='white-space:nowrap'><select data-zi='" + i + "'"
    + (PUO_BASE ? "" : " disabled title='Sola lettura per il tuo livello'")
    + " title='" + escA(daDare ? "La scelta vale anche per le prossime fatture con la stessa descrizione dello stesso fornitore"
      : "Sottogruppo assegnato a mano: si può cambiare o togliere") + (righe.length > 1 ? " (" + righe.length + " descrizioni)" : "") + "'"
    + " style='font:inherit;font-size:13.5px;padding:2px 4px;border-radius:5px;border:1px solid "
    + (daDare ? "var(--acc)" : "var(--line)") + ";background:var(--panel);color:var(--tx)'>" + opz + "</select>"
    + " <span class='p sm' data-zi-st></span></span>";
}
/* Chi applica il benchmark proposto (richiesta del cliente 24/10): accanto al «min …» si legge SUBITO di quale prodotto e'
   il prezzo piu' basso, di quale fornitore e di che giorno, con il prezzo per unita'. Se il minimo e' proprio di questo
   articolo lo si dice («questo articolo») ma il prezzo resta scritto: e' il valore che lo battezza benchmark. */
function chiBench(a, px) {
  const nome = a.desc || a.nome || "";
  const suo = (px.righe || []).indexOf(a.r) >= 0, um = a.r && a.r.unita;
  /* D-180: un bottone, non un testo: «il benchmark deve essere sempre cliccabile». Apre la scheda del prodotto che lo fa, anche se
     nel periodo scelto non e' stato comprato (la scheda si apre sui 12 mesi del benchmark). */
  /* Walter, 28/11: il prodotto da cui deriva il benchmark non sta in vista subito: una freccetta «riferimento benchmark» lo apre */
  return "<details class='rb-ref'><summary>riferimento benchmark</summary>"
    + "<button type='button' class='sa-link rb-chi' " + dtBench(a, um) + " title='Apri la scheda: il prezzo più basso pagato negli ultimi 12 mesi: "
    + escA(nome) + " · " + escA(a.f || "") + " · " + escA(dIT(a.d)) + "'><b>" + num(a.p, 2) + " €" + (um ? "/" + esc(um) : "") + "</b> · "
    + esc(nome) + " · " + esc(a.f || "n/d") + " · " + esc(dIT(a.d)) + " ↗</button></details>";
}
/* gli attributi che dicono quale prodotto apre un benchmark: nome della referenza, descrizione in fattura, fornitore, unita' */
function dtBench(a, um) {
  const r = a.r || {};
  return "data-rb-min data-rb-p='" + escA(r.prodotto || "") + "' data-rb-d='" + escA(r.descrizione || "") + "' data-rb-f='" + escA(a.f || "")
    + "' data-rb-u='" + escA(um || (r.unita || "")) + "'";
}
function apriBench(el) {
  const f = el.dataset.rbF, u = el.dataset.rbU;
  const apri = p => !!p && window.MEDUZA_APRI_ARTICOLO({ prodotto: p, fornitore: f, unita: u });
  if (!apri(el.dataset.rbP) && !apri(el.dataset.rbD)) {
    el.title = "Questo articolo non si trova fra gli articoli degli ultimi 12 mesi: apri la fattura dal registro";
    el.classList.add("sa-link-no");
  }
}
/* ---- SCEGLI BENCHMARK (D-180, richiesta del cliente 26/10) ---- */
/* Il benchmark di un confronto e' il prezzo piu' basso dei 12 mesi fra i prodotti del gruppo (zona, unita'). Qui si sceglie invece QUALE
   prodotto lo fa: vale il suo minimo dei 12 mesi. Il tasto sta nella scheda di ogni articolo e sopra ogni gruppo (o zona); stessa
   chiave di confronto, quindi la scelta fatta dal gruppo si vede nella scheda e viceversa. Salva in `benchmark_scelto`. */
const bsOk = () => PUO_BASE && window.BENCH_SCELTI_OK !== false;
function bsTasto(bk) {
  return "<button type='button' class='sa-btn' data-bn-sc='" + escA(M.benchSceltaChiave(bk)) + "'"
    + (bsOk() ? " title='Modifica il riferimento: scegli quale prodotto fa da benchmark fra quelli di questo confronto'"
      : " disabled title='" + (PUO_BASE ? "Non ancora disponibile: manca la tabella sul database" : "Sola lettura per il tuo livello") + "'")
    + ">Modifica riferimento</button>";
}
/* Il pannello con i prodotti del confronto (il piu' basso per primo); un clic salva. `ch` e' la chiave del confronto col separatore «¦». */
function bsPannello(host, ch, dopo) {
  const c = M.benchCandidati(M.benchChiaveDa(ch), M.range(0), true);
  host.hidden = false;
  if (!c || !c.lista.length) { host.innerHTML = "<div class='p sm'>Nessun prodotto da scegliere in questo confronto, negli ultimi 12 mesi.</div>"; return; }
  const um = c.unita ? "/" + c.unita : "";
  const MAX = 150, righe = c.lista.slice(0, MAX);
  host.innerHTML = "<div class='bsc-h'>Quale prodotto fa da benchmark" + (c.nome ? " per «" + esc(c.nome) + "»" : "")
    + "? Vale il suo prezzo più basso degli ultimi 12 mesi. " + num(c.lista.length) + (c.lista.length === 1 ? " prodotto" : " prodotti") + ", dal più economico.</div>"
    + "<div class='bsc-l'>" + righe.map((x, i) => "<button type='button' class='bsc-r" + (x.attuale ? " on" : "") + "' data-bsc='" + i + "'>"
      + "<b>" + num(x.p, 2) + " €" + esc(um) + "</b> <span>" + esc(x.desc) + "</span> <span class='p sm'>" + esc(x.f || "n/d") + " · "
      + esc(dIT(x.d)) + " · " + num(x.n) + (x.n === 1 ? " acquisto" : " acquisti") + "</span>"
      + (x.attuale ? " <span class='sa-tag on'>" + (c.scelto ? "scelto" : "il più basso") + "</span>" : "") + "</button>").join("") + "</div>"
    + (c.lista.length > MAX ? "<div class='p sm'>…e altri " + num(c.lista.length - MAX) + " più cari.</div>" : "")
    + (c.scelto ? "<button type='button' class='sa-btn' data-bsc-auto>Torna al più basso (automatico)</button>" : "")
    + " <span class='p sm' data-bsc-st></span>";
  const st = host.querySelector("[data-bsc-st]");
  host.onclick = function (e) {
    const b = e.target.closest && e.target.closest("button[data-bsc], button[data-bsc-auto]");
    if (!b || b.disabled) return;
    const x = b.hasAttribute("data-bsc") ? righe[+b.dataset.bsc] : null;
    host.querySelectorAll("button").forEach(t => { t.disabled = true; });
    st.textContent = "salvo…";
    fetch("/api/prezzi_base", {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bench_scelti: [{ chiave: ch, descrizione: x ? x.desc : null, fornitore: x ? x.f : null }] }),
    }).then(function (r) {
      if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
      return r.json().then(function (j) { return { ok: r.ok && j && j.ok, j: j }; });
    }).then(function (esito) {
      if (!esito.ok) throw new Error((esito.j && esito.j.errore) || "salvataggio non riuscito");
      M.benchScelteScritte(esito.j.scritto);
      dopo();
    }).catch(function (err) {
      host.querySelectorAll("button").forEach(t => { t.disabled = false; });
      st.textContent = "non salvato: " + (err && err.message ? err.message : "errore");
    });
  };
}
/* Sopra un gruppo (o una sua zona): il benchmark di quel confronto, da dove viene e il tasto. Una barra per ogni confronto «di gruppo»
   (chi ha il gruppo in KG o LT): la chiave si legge dalla prima riga di ogni articolo. */
function bnBarra(refs, c, s, g, z, R) {
  const chiavi = new Set();
  for (const rf of refs) for (const b of rf.prezzi || []) {
    const r = b.righe && b.righe[0], k = r ? M.benchChiave(r) : null;
    if (k && k.charAt(0) === "G") chiavi.add(k);
  }
  let h = "";
  for (const k of chiavi) {
    const a = M.benchPuntoDi(k, R, true);
    if (!a) continue;
    const um = a.r && a.r.unita;
    h += "<div class='rb-bg' data-bn-cat='" + escA(c.k) + "' data-bn-sub='" + escA(s.k) + "' data-bn-grp='" + escA(g.k == null ? "" : g.k)
      + "' data-bn-zona='" + escA(z ? z.k : "") + "'>"
      + "<span class='rb-bg-t'>Benchmark</span> <b>" + num(a.p, 2) + " €" + (um ? "/" + esc(um) : "") + "</b> "
      + "<details class='rb-ref' style='display:inline-block;vertical-align:top'><summary>riferimento benchmark</summary>"
      + "<button type='button' class='sa-link' " + dtBench(a, um) + " title='Apri la scheda di questo prodotto'>" + esc(a.desc) + " · " + esc(a.f || "n/d")
      + " · " + esc(dIT(a.d)) + " ↗</button></details> "
      + "<span class='sa-tag" + (a.scelto ? " on" : "") + "'>" + (a.scelto ? "scelto" : "il più basso") + "</span> " + bsTasto(k)
      + (a.sceltoNo ? "<div class='p sm'>⚠️ Il prodotto scelto non è stato comprato negli ultimi 12 mesi: vale il più basso.</div>" : "")
      + "<div class='bsc' data-bsc-host hidden></div></div>";
  }
  return h;
}
/* I clic della tabella e delle barre: il benchmark si apre sempre, il tasto «Scegli benchmark» apre il pannello e dopo il salvataggio
   la pagina si ridisegna e il gruppo si riapre dov'era */
function agganciaBench(card) {
  card.addEventListener("click", function (e) {
    const m = e.target.closest && e.target.closest("[data-rb-min]");
    if (m && card.contains(m)) { e.stopPropagation(); apriBench(m); return; }
    const sc = e.target.closest && e.target.closest("button[data-bn-sc]");
    const bar = sc && sc.closest(".rb-bg");
    if (!sc || !bar || !card.contains(bar) || sc.disabled) return;
    e.stopPropagation();
    const host = bar.querySelector("[data-bsc-host]");
    if (!host.hidden) { host.hidden = true; return; }
    bsPannello(host, sc.dataset.bnSc, function () {
      window._MEDUZA_RIAPRI = { cat: bar.dataset.bnCat, sub: bar.dataset.bnSub, grp: bar.dataset.bnGrp || "(senza gruppo)",
        zone: bar.dataset.bnZona ? [bar.dataset.bnZona] : [] };
      window.MEDUZA_RENDER_TIENI();
    });
  });
}
function quotaMacroCella(x, totaleMacro) {
  if (!(totaleMacro > 0) || !(x.tot > 0)) return "<span class='fl'>—</span>";
  const q = x.tot / totaleMacro * 100;
  return "<span class='p sm' title='" + escA(num(q, 2) + "% degli acquisti della macro nel periodo") + "'>" + (q < 0.1 ? "<0,1" : num(q, 1)) + "%</span>";
}
/* La colonna «Prezzo» (Walter, 28/11): l'ultimo prezzo registrato dell'articolo, nell'unita' dei prezzi; la «i» nell'intestazione lo dice */
function prezzoCella(px, um) {
  if (!px || !px.ult || px.unita === M.UM_ND || px.unita === "FATTURA") return "<span class='fl'>n/d</span>";
  return "<span class='rb-pz' title='" + escA("Ultimo prezzo registrato: " + dIT(px.ult.d) + (px.ult.f ? " · " + px.ult.f : "")) + "'><b>" + num(px.ult.p, 2)
    + "</b> <small>€/" + esc(px.unita) + "</small></span>";
}
function refTbl(refs, zc, totaleMacro, R) {
  const B = window._MEDUZA_BASE;
  /* data-sort-nome / data-sort-forn / data-sort-spesa su ogni <tr>
     consentono il riordinamento lato client senza ricostruire l'HTML */
  const rows = refs.map(x => {
    const forn  = x.fornitori && x.fornitori.length ? x.fornitori[0] : "";
    const um    = x.unita || "";
    const k     = chiaveSelezione(x.k, forn, um);
    const val   = B ? B.get(k) : "";
    const inpId = "rb-" + k.replace(/[^a-zA-Z0-9]/g, "_").slice(0, 80);
    /* Vuoto, il campo propone il benchmark automatico (D-098): il prezzo piu' basso fra i
       fornitori negli ultimi 12 mesi (D-142), nella stessa unita' del campo. Non si salva: e' una proposta. */
    const px = x.prezzi && x.prezzi[0];
    const auto = !val && px && px.unita !== M.UM_ND && M.umNorm(um) === px.unita && M.benchDi
      ? M.benchDi(px.righe, R, true) : null;
    const baseInp = "<input type='text' inputmode='decimal' id='" + inpId + "'" + RO_BASE
      + " data-base-k='" + esc(k) + "' value='" + esc(val) + "' placeholder='"
      + (auto ? "min " + num(auto.p, 2) : PUO_BASE ? "es. 3,50" : "") + "'"
      + " title='" + (PUO_BASE ? "Benchmark: prezzo unitario (\u20ac) scritto a mano. Salvato automaticamente."
        : "Benchmark: prezzo unitario (\u20ac) scritto a mano. Sola lettura per il tuo livello.")
      + (auto ? " Vuoto vale l\u2019automatico: il prezzo pi\u00f9 basso pagato negli ultimi 12 mesi fra i fornitori ("
        + escA(auto.f) + ", " + escA(dIT(auto.d)) + ")." : "") + "'"
      /* lo stile sta nella classe (cruscotto.html, .rb-inp): ripetuto in linea su migliaia di righe era
         un terzo dell'HTML di Articoli da leggere a ogni apertura (D-116) */
      + " class='rb-inp'>"
      + "<span class='p sm rb-st' id='" + inpId + "-st'></span>"
      + (auto ? chiBench(auto, px) : "");
    return {
      rowAttr: "data-sort-nome='" + esc(x.k.toUpperCase()) + "'"
        + " data-sort-forn='" + esc(forn.toUpperCase()) + "'"
        + " data-sort-spesa='" + (x.tot || 0) + "'"
        + " data-sort-quota='" + (x.tot || 0) + "'"
        + " data-sort-prezzo='" + (px && px.ult && px.unita !== M.UM_ND && px.unita !== "FATTURA" ? px.ult.p : "") + "'"
        + " data-sort-bench='" + (() => { const n = parseFloat(String(val || "").replace(",", ".")); return n > 0 ? n : auto ? auto.p : ""; })() + "'"
        + (x._i != null ? " data-i='" + x._i + "'" : ""),
      c: [
        (msOn() ? "<input type='checkbox' class='ms-chk' data-sel-k='" + esc(k) + "' aria-label='Seleziona " + escA(x.k)
          + "' title='Seleziona per spostare più articoli insieme'> " : "")
        + "<span data-ref-k='" + esc(k) + "' class='rb-nome' title='Clicca per i dettagli'>"
        + esc(x.k) + "</span>" + selZona(x, zc)
        /* il carrello (D-191): aggiunge il prodotto alla lista della spesa di un centro, come in Ordini. Solo con il permesso. */
        + (window.MEDUZA_REPARTI && window.MEDUZA_REPARTI.puo() && !(x._rr && x._rr[0] && x._rr[0]._cx) ? " <button type='button' class='rb-cart' data-cart title='Aggiungi al carrello (lista della spesa)' aria-label='Aggiungi al carrello: "
          + escA(x.k) + "'>🛒</button>" : ""),
        forn ? "<span class='p' style='font-size:13.5px'>" + esc(forn) + "</span>"
             : "<span class='fl'>n/d</span>",
        quotaMacroCella(x, totaleMacro),
        prezzoCella(px, um),
        baseInp,
      ],
    };
  });
  /* D-155: la freccia accanto a \u00abArticolo\u00bb sceglie l'ordine (per spesa o alfabetico): la apre agganciaOrdine */
  return tbl([(msOn() ? "<input type='checkbox' class='ms-chk' data-sel-tutti aria-label='Seleziona tutti gli articoli di questa tabella'"
      + " title='Seleziona tutti gli articoli di questa tabella (quelli che si vedono)'> " : "")
    + "<button type='button' class='mt-ord' data-merc-ord aria-haspopup='true' title='Scegli l\u2019ordine: per spesa o alfabetico'>Articolo</button>",
    "<button type='button' class='mt-col' data-merc-col='forn' title='Ordina per fornitore'>Fornitore</button>",
    "<button type='button' class='mt-col' data-merc-col='quota' title='Ordina per quota di spesa sulla macro'>% macro</button>",
    "<button type='button' class='mt-col' data-merc-col='prezzo' title='Ordina per ultimo prezzo'>Prezzo</button> <span class='fo-i fo-i-s' role='img' tabindex='0' title='Ultimo prezzo registrato' aria-label='Ultimo prezzo registrato'></span>",
    "<button type='button' class='mt-col' data-merc-col='bench' title='Ordina per benchmark'>" + "Benchmark \u20ac" + "</button>"], rows);
}

/* Aggancia il click sulle referenze [data-ref-k] nel container: apre il pannello
   di dettaglio cercando il match nell'indice passato e chiamando openFn(x). */
function agganciaRefClick(container, indice, openFn) {
  container.addEventListener("click", function (e) {
    const cart = e.target.closest && e.target.closest("button[data-cart]");
    if (cart && container.contains(cart)) {
      e.stopPropagation(); e.preventDefault();
      const tr0 = cart.closest("tr[data-i]"), x0 = tr0 ? indice[+tr0.dataset.i] : null;
      if (x0 && window.MEDUZA_ORDINI) window.MEDUZA_ORDINI.apriCarrello(x0, cart);
      return;
    }
    const span = e.target.closest("[data-ref-k]");
    if (!span) return;
    e.stopPropagation();
    /* La riga porta la posizione dell'articolo nell'indice (`data-i`): e' la via sicura. Il testo della chiave no: un
       nome con un a-capo o spazi doppi (capita nelle descrizioni dei fornitori, es. Arthur's Selection) viene riscritto dal
       browser quando legge l'attributo e non combacerebbe piu' col nome vero. */
    const tr = span.closest("tr[data-i]");
    let x = tr ? indice[+tr.dataset.i] : null;
    if (!x) {
      /* k = "prodotto|fornitore|unita" — ripiego: nome + fornitore nell'indice, senza guardare gli spazi */
      const parti = span.dataset.refK.split("|");
      const piega = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
      const nome = piega(parti[0]), forn = piega(parti[1] || ""), um = parti[2] || "";
      x = indice.find(function (r) {
        return piega(r.nome) === nome && (r.fornitori || []).some(f => piega(f) === forn) && (r.unita || "") === um;
      }) || indice.find(function (r) { return piega(r.nome) === nome; });
    }
    if (x) openFn(x);
  });
}

/* Aggancia il salvataggio automatico al blur per tutti gli input [data-base-k]
   presenti nel container passato. Chiamare dopo ogni refTbl inserita nel DOM. */
function agganciaBaseInputs(container) {
  const B = window._MEDUZA_BASE;
  if (!B) return;
  container.querySelectorAll("input[data-base-k]").forEach(el => {
    if (el._baseHooked || el.readOnly) return;
    el._baseHooked = true;
    el.addEventListener("blur", function () {
      const k  = el.dataset.baseK;
      const v  = el.value.trim().replace(".", ",");
      const st = document.getElementById(el.id + "-st");
      if (st) st.textContent = "\u231b";
      B.salva(k, v, function (ok) {
        if (!st) return;
        st.textContent = ok ? "\u2713" : "\u26a0";
        if (ok) setTimeout(function () { if (st) st.textContent = ""; }, 2000);
      });
    });
    /* Salva anche su Enter senza perdere il focus */
    el.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); el.blur(); }
    });
  });
}


/* ============================================================= CONFRONTO */
/* "Mettere questi dati in relazione agli anni precedenti attraverso 2 finestre di
    ricerca distinte" + "prezzo medio con 2 sezioni di ricerca distinte per periodo" */
let CF = null;

function cfInit() {
  const ms = M.mesi();
  const n = ms.length;
  const half = Math.max(1, Math.floor(n / 2));
  CF = { aDa: ms[n - half] || ms[0], aA: ms[n - 1],
         bDa: ms[0], bA: ms[Math.max(0, n - half - 1)] || ms[0] };
}

function cfSel(id, val) {
  return "<select id='" + id + "'>" + M.mesi().map(m =>
    "<option value='" + m + "'" + (m === val ? " selected" : "") + ">"
      + M.ymLabel(m) + "</option>").join("") + "</select>";
}

/* -------------------------------------------------- preset anno su anno */
/* "Le fatture degli ultimi due anni, o anche tra esse": il confronto utile e'
   stesso periodo, anno precedente. Con due select di mesi si puo' fare a mano,
   ma nessuno lo fa e chi lo fa sbaglia l'allineamento dei mesi (confrontare
   agosto con marzo su un lido stagionale non significa niente).

   Il preset si calcola sui mesi REALMENTE presenti nei dati e si spegne se
   l'anno precedente non c'e'. */
function annoPrec(ym) { return (+ym.slice(0, 4) - 1) + ym.slice(4); }

function cfPreset() {
  const ms = M.mesi();
  if (!ms.length) return null;
  const aA = ms[ms.length - 1];
  const aDa = ms.find(m => m >= annoPrec(aA)) || ms[0];    // ultimi 12 mesi disponibili
  const bDa = annoPrec(aDa), bA = annoPrec(aA);
  return { aDa, aA, bDa, bA,
    dispo: ms.some(m => m >= bDa && m <= bA),
    /* mesi dell'anno precedente effettivamente coperti: e' l'unica misura che
       dice se il confronto e' leggibile o e' un artefatto della finestra */
    mesiB: ms.filter(m => m >= bDa && m <= bA).length,
    mesiA: ms.filter(m => m >= aDa && m <= aA).length };
}

function prezziAgg(w) {
  const o = {};
  for (const x of M.righeIn(w)) {
    const a = o[x.prodotto] || (o[x.prodotto] = { prodotto: x.prodotto, unita: x.unita,
      categoria: x.categoria, qty: 0, tot: 0, n: 0, pq: 0, pt: 0 });
    a.qty += x.qty; a.tot += x.totale; a.n++;
    /* il prezzo medio non conta le righe delle fatture escluse dai prezzi (D-154); la spesa si */
    if (!M.rigaEsclusa(x)) { a.pq += x.qty; a.pt += x.totale; }
  }
  for (const k in o) o[k].pm = o[k].pq ? o[k].pt / o[k].pq : null;
  return o;
}

V.confronto = function () {
  if (!CF) cfInit();
  const wA = M.ymWindow(CF.aDa, CF.aA), wB = M.ymWindow(CF.bDa, CF.bA);
  const A = M.aggWindow(wA), B = M.aggWindow(wB);
  const rA = M.refAgg(wA), rB = M.refAgg(wB);

  const PR = cfPreset();

  let h = "<div class='sh'>Confronto tra due periodi<span class='mod'>M1 · M2 · M6</span></div>"
    + "<div class='sd'>Due finestre di ricerca indipendenti: si scelgono qui sotto.</div>"
    /* Qui il selettore in alto non può valere per costruzione: la vista confronta DUE
       periodi, e un terzo imposto dall'header non avrebbe posto dove entrare. Era già
       scritto, ma in mezzo alla descrizione; ora usa la barra condivisa così il messaggio
       è lo stesso delle altre viste a finestra propria (D-044). */
    + V._periodoAltrove("Finestre scelte in questa sezione", wA.from, wB.to);

  /* Scorciatoia anno su anno, col suo limite scritto accanto invece che scoperto
     dopo: se l'anno precedente non e' sul disco il pulsante e' spento e dice
     perche'. Un confronto contro una finestra vuota produce un −100% che sembra
     un crollo del fatturato e invece e' un buco nei dati. */
  if (PR) {
    h += "<div class='card' style='margin-top:12px'>"
      + "<h3>Anno su anno<span class='mod'>due anni di fatture</span></h3>"
      + "<div class='hint'>Allinea A agli ultimi 12 mesi e B agli stessi mesi dell'anno prima. "
      + "Sul disco: <b>" + num(PR.mesiA) + "</b> mesi nel periodo recente, <b>"
      + num(PR.mesiB) + "</b> nell'anno precedente.</div>"
      + (PR.dispo
        ? "<button id='cf-yoy' style='margin-top:8px;background:var(--panel2);"
          + "border:1px solid var(--acc);color:var(--tx);border-radius:99px;padding:7px 15px;"
          + "font:inherit;font-size:14px;cursor:pointer'>⇄ "
          + M.ymLabel(PR.aDa) + "–" + M.ymLabel(PR.aA) + "  contro  "
          + M.ymLabel(PR.bDa) + "–" + M.ymLabel(PR.bA) + "</button>"
        : "<div class='note' style='margin-top:8px'><b>Non disponibile.</b> I dati coprono "
          + "un solo periodo (" + M.ymLabel(M.mesi()[0]) + " → " + M.ymLabel(PR.aA) + "): "
          + "l'anno precedente non è ancora stato scaricato. Si sblocca con "
          + "<code>node scripts/ingest.js --giorni=730</code>, poi "
          + "<code>node scripts/riclassifica.js</code>.</div>")
      + "</div>";
  }

  h += "<div class='grid g2'>"
    + "<div class='card'><h3 style='color:var(--acc)'>Finestra A</h3>"
    + "<div class='hint'>" + dIT(wA.from) + " → " + dIT(wA.to) + " · " + num(wA.gg) + " giorni</div>"
    + "<div style='display:flex;gap:10px;align-items:flex-end'>"
    + "<div><label class='fl2'>Da</label>" + cfSel("cf-ada", CF.aDa) + "</div>"
    + "<div><label class='fl2'>A</label>" + cfSel("cf-aa", CF.aA) + "</div></div></div>"
    + "<div class='card'><h3 style='color:var(--warn)'>Finestra B</h3>"
    + "<div class='hint'>" + dIT(wB.from) + " → " + dIT(wB.to) + " · " + num(wB.gg) + " giorni</div>"
    + "<div style='display:flex;gap:10px;align-items:flex-end'>"
    + "<div><label class='fl2'>Da</label>" + cfSel("cf-bda", CF.bDa) + "</div>"
    + "<div><label class='fl2'>A</label>" + cfSel("cf-ba", CF.bA) + "</div></div></div>"
    + "</div>";

  if (wA.gg !== wB.gg) {
    h += "<div class='note' style='margin-top:14px'><b>Finestre di ampiezza diversa</b> ("
      + num(wA.gg) + " gg contro " + num(wB.gg) + " gg). I totali non sono confrontabili "
      + "direttamente: guarda le colonne normalizzate al giorno e le percentuali.</div>";
  }

  const met = [
    ["Fatturato", A.fatt, B.fatt, eur, 1],
    ["Materie prime", A.materie, B.materie, eur, 1],
    ["Costi fissi", A.fissi, B.fissi, eur, 1],
    ["Margine lordo", A.ml, B.ml, eur, 1],
    ["EBITDA", A.ebitda, B.ebitda, eur, 1],
    ["Coperti", A.coperti, B.coperti, v => num(v, 0), 1],
    ["Ticket medio", A.ticket, B.ticket, v => eur(v, 2), 0],
    ["Food cost %", A.foodPct, B.foodPct, v => pct(v), 0],
    ["Margine lordo %", A.mlPct, B.mlPct, v => pct(v), 0],
    ["EBITDA %", A.ebitdaPct, B.ebitdaPct, v => pct(v), 0],
    ["Fatture acquisto", A.nFatture, B.nFatture, v => num(v, 0), 1],
    ["Margine articoli", sum(rA, x => x.margine), sum(rB, x => x.margine), eur, 1],
  ];

  h += "<div class='card' style='margin-top:14px'><h3>Metriche a confronto</h3>"
    + "<div class='hint'>Δ% sul valore assoluto; la colonna /giorno normalizza le ampiezze diverse</div>"
    + tbl(["Metrica", "A", "B", "Δ A vs B", "A /giorno", "B /giorno"],
        met.map(([lab, va, vb, fmt, perDay]) => ({ c: [
          "<b>" + esc(lab) + "</b>", fmt(va), fmt(vb), dlHtml(delta(va, vb)),
          perDay && wA.gg ? fmt(va / wA.gg) : "<span class='fl'>—</span>",
          perDay && wB.gg ? fmt(vb / wB.gg) : "<span class='fl'>—</span>"] })))
    + "</div>";

  /* prezzi medi d'acquisto: il cliente lo chiede esplicitamente con 2 sezioni di ricerca */
  const pA = prezziAgg(wA), pB = prezziAgg(wB);
  const keys = [...new Set(Object.keys(pA).concat(Object.keys(pB)))]
    .sort((x, y) => ((pA[y] ? pA[y].tot : 0) - (pA[x] ? pA[x].tot : 0)));

  h += "<div class='card' style='margin-top:14px'>"
    + "<h3>Prezzo medio d'acquisto · A contro B<span class='mod'>M3</span></h3>"
    + "<div class='hint'>Confronto diretto del prezzo unitario medio pagato nelle due finestre. "
    + "Verde = prezzo sceso, rosso = prezzo salito.</div>"
    + tbl(["Prodotto", "Categoria", "Prezzo medio A", "Prezzo medio B", "Δ prezzo", "Spesa A", "Spesa B"],
        keys.slice(0, 40).map(k => {
          const xa = pA[k], xb = pB[k];
          const d = (xa && xb && xa.pm != null && xb.pm != null) ? delta(xa.pm, xb.pm) : null;
          const cls = d == null ? "fl" : d > 0.5 ? "dn" : d < -0.5 ? "up" : "fl";
          const arrow = d == null ? "n/d" : (d > 0 ? "▲ " : d < 0 ? "▼ " : "· ") + pct(Math.abs(d));
          return { c: [
            "<b>" + esc(k) + "</b> <span class='fl'>" + esc((xa || xb).unita) + "</span>",
            esc((xa || xb).categoria),
            xa && xa.pm != null ? eur(xa.pm, 2) : "<span class='fl'>—</span>",
            xb && xb.pm != null ? eur(xb.pm, 2) : "<span class='fl'>—</span>",
            "<span class='" + cls + "'>" + arrow + "</span>",
            xa ? eur(xa.tot) : "<span class='fl'>—</span>",
            xb ? eur(xb.tot) : "<span class='fl'>—</span>"] };
        }))
    + "</div>";

  h += "<div class='grid g2' style='margin-top:14px'>"
    + canvasCard("Conto economico A vs B", "Valori assoluti nelle due finestre", "c-cf1")
    + canvasCard("Fatturato per centro · A vs B", "Dove è cambiato il mix", "c-cf2")
    + "</div>";

  return { html: h, after: function () {
    const bind = (id, key) => {
      const el = document.getElementById(id);
      if (el) el.onchange = () => { CF[key] = el.value; window.MEDUZA_RENDER(); };
    };
    bind("cf-ada", "aDa"); bind("cf-aa", "aA"); bind("cf-bda", "bDa"); bind("cf-ba", "bA");

    const yoy = document.getElementById("cf-yoy");
    if (yoy) yoy.onclick = () => {
      CF = { aDa: PR.aDa, aA: PR.aA, bDa: PR.bDa, bA: PR.bA };
      window.MEDUZA_RENDER();
    };

    const s1 = [
      { lab: "A", v: [A.fatt, A.materie, A.fissi, A.ebitda], c: "#58a6ff" },
      { lab: "B", v: [B.fatt, B.materie, B.fissi, B.ebitda], c: "#d29922" }];
    chart(document.getElementById("c-cf1"), s1,
      { labels: ["Fatturato", "Materie", "Fissi", "EBITDA"], bars: 1 });
    document.getElementById("c-cf1-lg").innerHTML = legend(s1);

    const perCentro = w => {
      const o = {};
      for (const x of M.ricaviIn(w)) o[x.centro] = (o[x.centro] || 0) + x.imponibile;
      return o;
    };
    const ca = perCentro(wA), cb = perCentro(wB);
    const cs = D.centri.filter(c => ca[c] || cb[c]);
    const s2 = [
      { lab: "A", v: cs.map(c => ca[c] || 0), c: "#58a6ff" },
      { lab: "B", v: cs.map(c => cb[c] || 0), c: "#d29922" }];
    chart(document.getElementById("c-cf2"), s2, { labels: cs, bars: 1 });
    document.getElementById("c-cf2-lg").innerHTML = legend(s2);
  }};
};

/* ============================================================= PROMEMORIA */
/* Vista dedicata: pulsante + verde in cima, lista collassabile per
   categoria → sottocategoria → prodotto, chiusa di default. */
/* Ricerca e ordine dei Promemoria: sopravvivono al ridisegno (07/10), come MERC_STATO. */
const PRM_STATO = { q: "", sort: "" };
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.promemoria = () => { PRM_STATO.q = ""; };
V.promemoria = function () {
  const B = window._MEDUZA_BASE;
  const note = B ? B.getTutteNote() : {};
  const keys = Object.keys(note);

  /* Raggruppa per categoria → sottocategoria (note[chiave] è array) */
  const cats = {};
  keys.forEach(function (chiave) {
    const parti = chiave.split("|");
    const nome  = parti[0] || chiave;
    const forn  = parti[1] || "";
    const arr   = note[chiave]; /* array [{prezzo,unita,fornitore,data}] */
    let cat = "\u2014", sub = "\u2014";
    if (window._MEDUZA_INDICE) {
      const match = window._MEDUZA_INDICE.find(function (r) {
        return r.nome.toUpperCase() === nome.toUpperCase();
      });
      if (match) { cat = match.cat || "\u2014"; sub = match.sub || "\u2014"; }
    }
    if (!cats[cat]) cats[cat] = {};
    if (!cats[cat][sub]) cats[cat][sub] = [];
    cats[cat][sub].push({ chiave, nome, forn, arr });
  });

  /* Header: titolo + sort + pulsante + verde */
  let h = "<div class='card' style='margin-top:14px'>"
    + "<div style='display:flex;align-items:center;justify-content:space-between;"
    + "flex-wrap:wrap;gap:8px;margin-bottom:14px'>"
    + "<h3 style='margin:0'>Promemoria"
    + (keys.length ? " <span class='mod'>" + keys.length + " voc" + (keys.length === 1 ? "e" : "i") + "</span>" : "")
    + "</h3>"
    + "<div style='display:flex;align-items:center;flex-wrap:wrap;gap:8px'>"
    + "<div style='position:relative;display:inline-flex;align-items:center'>"
    + "<span style='position:absolute;left:8px;font-size:14.5px;color:var(--tx2);pointer-events:none' aria-hidden='true'>\uD83D\uDD0D</span>"
    + "<input id='prm-search-q' type='text' placeholder='Cerca promemoria\u2026' autocomplete='off'"
    + " style='font:inherit;font-size:13.5px;padding:4px 24px 4px 28px;border:1px solid var(--bd,#30363d);"
    + "border-radius:99px;background:var(--panel,#0d1117);color:var(--tx);width:170px'>"
    + "<button id='prm-search-clr' title='Cancella' style='display:none;position:absolute;right:6px;"
    + "background:none;border:none;color:var(--tx2);font-size:14.5px;cursor:pointer;padding:0 2px'>\u00d7</button>"
    + "</div>"
    + "<div style='display:flex;align-items:center;gap:6px'>"
    + "<span style='font-size:13.5px;color:var(--tx2)'>Ordina:</span>"
    + "<button id='prm-sort-nome' style='font:inherit;font-size:13.5px;padding:3px 8px;"
    + "border:1px solid var(--bd,#30363d);border-radius:4px;background:var(--acc,#58a6ff);"
    + "color:var(--su-acc,#0d1117);cursor:pointer'>A→Z</button>"
    + "<button id='prm-sort-forn' style='font:inherit;font-size:13.5px;padding:3px 8px;"
    + "border:1px solid var(--bd,#30363d);border-radius:4px;background:var(--panel2,#151b23);"
    + "color:var(--tx);cursor:pointer'>Fornitore</button>"
    + "<button id='prm-sort-data' style='font:inherit;font-size:13.5px;padding:3px 8px;"
    + "border:1px solid var(--bd,#30363d);border-radius:4px;background:var(--panel2,#151b23);"
    + "color:var(--tx);cursor:pointer'>Data ↓</button>"
    + (PUO_PRM ? "<button id='prm-add-btn'"
    + " style='font:inherit;font-size:14.5px;font-weight:600;padding:6px 16px;"
    + "border:none;border-radius:6px;background:#238636;color:#fff;cursor:pointer;"
    + "margin-left:4px'>&#43; Aggiungi</button>" : "")
    + "</div>"
    + "</div>"
    + "</div>"
    /* Form nascosto per nuovo promemoria manuale */
    + "<div id='prm-new-form' style='display:none;margin-bottom:16px;padding:12px;"
    + "border:1px solid #238636;border-radius:6px;background:var(--panel2,#151b23)'>"
    + "<div style='font-size:12.5px;font-weight:600;color:var(--tx2);margin-bottom:8px'>NUOVO PROMEMORIA</div>"
    + "<div class='ed-r'><div class='ed-c'>"
    + "<div style='display:grid;grid-template-columns:1fr 1fr;gap:8px'>"
    + _prmField("prm-new-prod",  "PRODOTTO",   "", false, "es. Polpo, Taralli…")
    + _prmField("prm-new-p",     "PREZZO \u20ac", "", false, "es. 2,80")
    + _prmField("prm-new-u",     "UNIT\u00c0",   "KG", false)
    + _prmField("prm-new-f",     "FORNITORE",    "", false, "es. Rossi Forniture")
    + "<div style='grid-column:1/-1'>"
    + "<label style='font-size:11px;color:var(--tx2);display:block;margin-bottom:2px'>DATA</label>"
    + "<input id='prm-new-d' type='text' value='" + (function(){const d=new Date();const z=n=>String(n).padStart(2,"0");return z(d.getDate())+"/"+z(d.getMonth()+1)+"/"+d.getFullYear();}()) + "'"
    + " style='width:140px;font:inherit;font-size:13.5px;padding:4px 7px;"
    + "border:1px solid var(--bd,#30363d);border-radius:4px;"
    + "background:var(--panel,#0d1117);color:var(--tx)'>"
    + "</div>"
    + "</div></div>"
    + "<div class='ed-az'>"
    + "<button id='prm-new-save'"
    + " style='font:inherit;font-size:13.5px;padding:4px 14px;"
    + "border:none;border-radius:4px;background:#238636;color:#fff;cursor:pointer'>Salva</button>"
    + "<button id='prm-new-cancel'"
    + " style='font:inherit;font-size:13.5px;padding:4px 14px;"
    + "border:1px solid var(--bd,#30363d);border-radius:4px;"
    + "background:none;color:var(--tx2);cursor:pointer'>Annulla</button>"
    + "<span id='prm-new-st' class='ed-st'></span>"
    + "</div></div></div>";

  if (!keys.length) {
    h += "<div class='sd'>Nessun promemoria ancora. Clicca <b>+ Aggiungi</b> oppure apri "
      + "un prodotto dalla sezione <b>Articoli</b> e compila il riquadro \uD83D\uDCCB PROMEMORIA.</div>";
  } else {
    /* Lista collassabile per categoria, chiusa di default */
    Object.keys(cats).sort().forEach(function (cat) {
      const nCat = Object.values(cats[cat]).reduce(function (s, v) { return s + v.length; }, 0);
      const emoCat = (window._MEDUZA_INDICE && M && M.emoCat) ? (M.emoCat(cat) || "") : "";
      h += "<details style='margin-bottom:8px'>"
        + "<summary style='cursor:pointer;list-style:none;display:flex;align-items:center;"
        + "justify-content:space-between;padding:8px 10px;border-radius:6px;"
        + "background:var(--panel2,#151b23);font-weight:600;font-size:14.5px'>"
        + "<span>" + (emoCat ? emoCat + "\u00a0" : "") + esc(cat) + "</span>"
        + "<span style='font-size:12.5px;font-weight:400;color:var(--tx2)'>"
        + nCat + " promemori" + (nCat === 1 ? "o" : "") + "</span>"
        + "</summary>";

      Object.keys(cats[cat]).sort().forEach(function (sub) {
        const voci = cats[cat][sub];
        const emoSub = (M && M.emoSub) ? (M.emoSub(sub) || "") : "";
        h += "<details style='margin:6px 0 0 12px'>"
          + "<summary style='cursor:pointer;list-style:none;font-size:13.5px;"
          + "color:var(--tx2);padding:4px 6px'>"
          + "\u21b3 " + (emoSub ? emoSub + "\u00a0" : "") + esc(sub)
          + " <span style='font-size:12.5px'>(" + voci.length + ")</span>"
          + "</summary>"
          + "<div id='prm-sub-" + (cat+"|"+sub).replace(/[^a-zA-Z0-9]/g,"_").slice(0,60)
          + "' style='margin-top:8px;display:flex;flex-direction:column;gap:8px;padding:0 4px'>";

        voci.sort(function (a, b) { return a.nome.localeCompare(b.nome); }).forEach(function (v) {
          const pid = "prm-" + v.chiave.replace(/[^a-zA-Z0-9]/g, "_").slice(0, 70);
          const ultima = v.arr.length ? v.arr[v.arr.length - 1] : {};
          /* Riga prodotto: mostra ultima voce nel summary, storico espandibile */
          const riepilogo = [
            ultima.prezzo ? ultima.prezzo + "\u00a0\u20ac/" + (ultima.unita || "KG") : "",
            ultima.fornitore || "", ultima.data || "",
          ].filter(Boolean).join(" \u00b7 ");
          /* data-sort-* e data-prm-q per riordinamento e ricerca */
          const qTesto = (v.nome + " " + cat + " " + sub + " " + (ultima.fornitore || "") + " "
            + v.arr.map(function(e){ return (e.fornitore||"") + " " + (e.prezzo||"") + " " + (e.data||""); }).join(" "))
            .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
          h += "<details data-sort-nome='" + esc(v.nome.toUpperCase()) + "'"
            + " data-sort-forn='" + esc((ultima.fornitore||"").toUpperCase()) + "'"
            + " data-sort-data='" + esc(ultima.data||"") + "'"
            + " data-prm-q='" + esc(qTesto) + "'"
            + " style='border:1px solid var(--bd,#30363d);border-radius:6px;"
            + "background:var(--panel2,#151b23);overflow:hidden'>"
            + "<summary style='cursor:pointer;list-style:none;display:flex;align-items:center;"
            + "justify-content:space-between;padding:8px 12px;gap:12px'>"
            + "<span style='font-weight:600;font-size:14.5px'>" + esc(v.nome) + "</span>"
            + "<span style='font-size:13.5px;color:var(--tx2);white-space:nowrap'>"
            + esc(riepilogo || "\u2014")
            + (v.arr.length > 1 ? " <span style='font-size:12.5px'>+" + (v.arr.length-1) + " altre</span>" : "")
            + "</span>"
            + "</summary>"
            /* Storico voci nell'espanso */
            + "<div style='padding:8px 12px;border-top:1px solid var(--bd,#30363d)'>"
            + v.arr.map(function(entry, i) {
                const eid = pid + "-e" + i;
                const er = [
                  entry.prezzo ? entry.prezzo + "\u00a0\u20ac/" + (entry.unita||"KG") : "",
                  entry.fornitore||"", entry.data||"",
                ].filter(Boolean).join(" \u00b7 ");
                return "<details style='border:1px solid var(--bd,#30363d);border-radius:5px;"
                  + "margin-bottom:6px;overflow:hidden'>"
                  + "<summary style='cursor:pointer;list-style:none;padding:6px 10px;"
                  + "font-size:13.5px;display:flex;justify-content:space-between'>"
                  + "<span>" + esc(er || "(vuoto)") + "</span>"
                  + "</summary>"
                  + "<div style='padding:8px 10px;border-top:1px solid var(--bd,#30363d)'>"
                  + "<div class='ed-r'><div class='ed-c'>"
                  + "<div style='display:grid;grid-template-columns:1fr 1fr;gap:6px'>"
                  + _prmField(eid+"-p","PREZZO \u20ac", entry.prezzo||"")
                  + _prmField(eid+"-u","UNIT\u00c0",    entry.unita||"KG")
                  + _prmField(eid+"-f","FORNITORE",     entry.fornitore||"", true)
                  + _prmField(eid+"-d","DATA",          entry.data||"")
                  + "</div></div>"
                  + "<div class='ed-az'>"
                  + (PUO_PRM ? "<button data-prm-save='" + esc(v.chiave) + "' data-prm-idx='" + i + "'"
                  + " style='font:inherit;font-size:13.5px;padding:2px 10px;"
                  + "border:none;border-radius:4px;background:#238636;color:#fff;cursor:pointer'>Salva</button>"
                  + "<button data-prm-del='" + esc(v.chiave) + "' data-prm-idx='" + i + "'"
                  + " style='font:inherit;font-size:13.5px;padding:2px 10px;"
                  + "border:1px solid var(--bad,#f85149);border-radius:4px;"
                  + "background:none;color:var(--bad,#f85149);cursor:pointer'>Elimina</button>" : "")
                  + "<span id='" + eid + "-st' class='ed-st'></span>"
                  + "</div></div></div></details>";
              }).join("")
            + "</div></details>";
        });

        h += "</div></details>";
      });
      h += "</details>";
    });
  }

  h += "</div>";

  return { html: h, after: function () {
    const sec = document.getElementById("s-promemoria");
    if (!sec || !B) return;

    /* Toggle form nuovo */
    const addBtn    = document.getElementById("prm-add-btn");
    const newForm   = document.getElementById("prm-new-form");
    const cancelBtn = document.getElementById("prm-new-cancel");
    const saveNew   = document.getElementById("prm-new-save");
    if (addBtn && newForm) {
      addBtn.addEventListener("click", function () {
        newForm.style.display = newForm.style.display === "none" ? "" : "none";
      });
    }
    if (cancelBtn && newForm) {
      cancelBtn.addEventListener("click", function () { newForm.style.display = "none"; });
    }
    /* Salva nuovo promemoria manuale: usa il campo PRODOTTO come chiave */
    if (saveNew) {
      saveNew.addEventListener("click", function () {
        const prod = (document.getElementById("prm-new-prod") || {}).value.trim();
        if (!prod) { alert("Inserisci il nome del prodotto."); return; }
        const obj = {
          prezzo:    (document.getElementById("prm-new-p") || {}).value.trim(),
          unita:     (document.getElementById("prm-new-u") || {}).value.trim() || "KG",
          fornitore: (document.getElementById("prm-new-f") || {}).value.trim(),
          data:      (document.getElementById("prm-new-d") || {}).value.trim(),
        };
        const st = document.getElementById("prm-new-st");
        /* Chiave sintetica senza fornitore acquisti: prodotto||unita */
        const k = prod + "||" + (obj.unita || "KG");
        if (st) st.textContent = "\u231b";
        B.aggiungiNota(k, obj, function (ok) {
          if (st) st.textContent = ok ? "\u2713" : "\u26a0 errore";
          if (ok) setTimeout(function () { window.MEDUZA_RENDER(); }, 600);
        });
      });
    }

    /* Salva voce esistente (con indice) */
    sec.querySelectorAll("[data-prm-save]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const k   = btn.dataset.prmSave;
        const i   = parseInt(btn.dataset.prmIdx, 10);
        const pid = "prm-" + k.replace(/[^a-zA-Z0-9]/g, "_").slice(0, 70);
        const eid = pid + "-e" + i;
        const obj = {
          prezzo:    (document.getElementById(eid + "-p") || {}).value || "",
          unita:     (document.getElementById(eid + "-u") || {}).value || "KG",
          fornitore: (document.getElementById(eid + "-f") || {}).value || "",
          data:      (document.getElementById(eid + "-d") || {}).value || "",
        };
        const st = document.getElementById(eid + "-st");
        if (st) st.textContent = "\u231b";
        B.aggiornaNota(k, i, obj, function (ok) {
          if (st) {
            st.textContent = ok ? "\u2713 salvato" : "\u26a0 errore";
            if (ok) setTimeout(function () { if (st) st.textContent = ""; }, 2000);
          }
        });
      });
    });

    /* Elimina voce (con indice) */
    sec.querySelectorAll("[data-prm-del]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const k = btn.dataset.prmDel;
        const i = parseInt(btn.dataset.prmIdx, 10);
        if (!confirm("Eliminare questa voce?")) return;
        B.rimuoviNota(k, i, function (ok) {
          if (ok) window.MEDUZA_RENDER();
        });
      });
    });

    /* Ricerca testo con lente */
    /* ricerca e ordine sopravvivono al ridisegno, come i filtri di Articoli (MERC_STATO) */
    const searchInp = document.getElementById("prm-search-q");
    const searchClr = document.getElementById("prm-search-clr");
    function filtraPromemoria(val) {
      const q = String(val || "").trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      if (searchClr) searchClr.style.display = q ? "" : "none";
      const catDetails = sec.querySelectorAll("details:not([data-sort-nome])");
      if (!q) {
        /* Ripristina visibilità e chiudi dettagli automatici */
        sec.querySelectorAll("details[data-sort-nome]").forEach(function (d) { d.style.display = ""; });
        catDetails.forEach(function (d) {
          d.style.display = "";
          if (d.dataset.prmAutoOpened) {
            d.open = false;
            delete d.dataset.prmAutoOpened;
          }
        });
        return;
      }
      const parole = q.split(/\s+/).filter(Boolean);
      /* Filtra ogni card prodotto */
      sec.querySelectorAll("details[data-sort-nome]").forEach(function (d) {
        const text = d.dataset.prmQ || "";
        const match = parole.every(function (w) { return text.indexOf(w) >= 0; });
        d.style.display = match ? "" : "none";
      });
      /* Aggiorna visibilità ed espansione per sottocategorie e categorie */
      sec.querySelectorAll("div[id^='prm-sub-']").forEach(function (subDiv) {
        const subDetails = subDiv.closest("details");
        const visibleInSub = subDiv.querySelectorAll("details[data-sort-nome]:not([style*='display: none'])").length;
        if (subDetails) {
          subDetails.style.display = visibleInSub > 0 ? "" : "none";
          if (visibleInSub > 0 && !subDetails.open) {
            subDetails.open = true;
            subDetails.dataset.prmAutoOpened = "1";
          }
        }
      });
      catDetails.forEach(function (catD) {
        if (!catD.querySelector("div[id^='prm-sub-']")) return;
        const visibleInCat = catD.querySelectorAll("details[data-sort-nome]:not([style*='display: none'])").length;
        catD.style.display = visibleInCat > 0 ? "" : "none";
        if (visibleInCat > 0 && !catD.open) {
          catD.open = true;
          catD.dataset.prmAutoOpened = "1";
        }
      });
    }

    if (searchInp) {
      searchInp.addEventListener("input", function () { PRM_STATO.q = searchInp.value; filtraPromemoria(searchInp.value); });
      searchInp.addEventListener("keydown", function (e) {
        if (e.key === "Escape") {
          searchInp.value = PRM_STATO.q = "";
          filtraPromemoria("");
        }
      });
    }
    if (searchClr) {
      searchClr.addEventListener("click", function () {
        if (searchInp) {
          searchInp.value = PRM_STATO.q = "";
          searchInp.focus();
        }
        filtraPromemoria("");
      });
    }

    /* Sort bottoni: Nome / Fornitore / Data */
    ["nome", "forn", "data"].forEach(function (tipo) {
      const btn = document.getElementById("prm-sort-" + tipo);
      if (!btn) return;
      btn.addEventListener("click", function () {
        PRM_STATO.sort = tipo;
        /* Evidenzia attivo */
        ["nome", "forn", "data"].forEach(function (t) {
          const b = document.getElementById("prm-sort-" + t);
          if (b) {
            b.style.background   = "var(--panel2,#151b23)";
            b.style.color        = "var(--tx)";
            b.style.borderColor  = "var(--bd,#30363d)";
          }
        });
        btn.style.background  = "var(--acc,#58a6ff)";
        btn.style.color       = "var(--su-acc,#0d1117)";
        btn.style.borderColor = "var(--acc,#58a6ff)";
        /* Riordina ogni contenitore di voci */
        sec.querySelectorAll("div[id^='prm-sub-']").forEach(function (container) {
          const items = Array.from(container.querySelectorAll("details[data-sort-nome]"));
          items.sort(function (a, b) {
            if (tipo === "nome") {
              return (a.dataset.sortNome || "").localeCompare(b.dataset.sortNome || "");
            }
            if (tipo === "forn") {
              const fc = (a.dataset.sortForn || "").localeCompare(b.dataset.sortForn || "");
              return fc || (a.dataset.sortNome || "").localeCompare(b.dataset.sortNome || "");
            }
            /* data: gg/mm/aaaa → aaaammgg per ordinare, recente prima */
            const da = (a.dataset.sortData || "").split("/").reverse().join("");
            const db = (b.dataset.sortData || "").split("/").reverse().join("");
            return db.localeCompare(da);
          });
          items.forEach(function (el) { container.appendChild(el); });
        });
      });
    });
    if (PRM_STATO.sort) { const b = document.getElementById("prm-sort-" + PRM_STATO.sort); if (b) b.click(); }
    if (searchInp && PRM_STATO.q) { searchInp.value = PRM_STATO.q; filtraPromemoria(PRM_STATO.q); }
  }};
};

/* Campo helper per la griglia promemoria */
function _prmField(id, label, val, full, ph) {
  return "<div" + (full ? " style='grid-column:1/-1'" : "") + ">"
    + "<label style='font-size:11px;color:var(--tx2);display:block;margin-bottom:2px'>"
    + label + "</label>"
    + "<input id='" + id + "' type='text' value='" + esc(val) + "'" + RO_PRM
    + (ph ? " placeholder='" + esc(ph) + "'" : "")
    + " style='width:100%;box-sizing:border-box;font:inherit;font-size:13.5px;"
    + "padding:4px 7px;border:1px solid var(--bd,#30363d);border-radius:4px;"
    + "background:var(--panel,#0d1117);color:var(--tx)'>"
    + "</div>";
}

})();
