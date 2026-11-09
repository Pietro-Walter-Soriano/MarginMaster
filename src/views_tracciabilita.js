/* MEDUZA — vista Tracciabilità Preparati (D-059)
 *
 * Registro digitale HACCP: schede di tracciabilità per ogni preparazione
 * (brodo, sugo, ecc.) con materie prime, lotti fornitore e lotto interno.
 *
 * NON usa il payload DATA: legge direttamente le API dedicate.
 *   GET /api/preparazioni  — lista schede
 *   GET /api/preparazione  — dettaglio singola scheda
 *   POST /api/preparazioni — crea scheda
 *   PUT  /api/preparazione — aggiorna scheda
 *   GET /api/materie_prime — suggeritore autocomplete
 *   GET /api/lotto-check   — calcolo lotto univoco lato server (usato dal form)
 */
(function () {
"use strict";
const V = window.VIEWS = window.VIEWS || {};
const esc = window.MEDUZA ? window.MEDUZA.esc : function(s) {
  return String(s == null ? "" : s)
    .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;").replace(/'/g,"&#39;");
};
/* Chi non ha "tracciabilita_modifica" (D-072) vede il registro e stampa schede ed
 * etichette, ma non crea, non modifica, non replica e non elimina. Il divieto vero e' nelle
 * API (403): qui si evita di offrire bottoni che finirebbero in un errore. Senza sessione
 * (test, file aperto a mano) tutto resta com'era. */
var SCRIVE = !window.MEDUZA || !window.MEDUZA.puo || window.MEDUZA.puo("tracciabilita_modifica");

/* Pittogrammi allergeni UE (Reg. 1169/2011) — SVG inline fedeli ai pittogrammi ufficiali.
 * Cerchio colorato per categoria + simbolo bianco. Dimensione nominale 40×40. */
var ALLERGENI = [
  /* Crostacei — arancio #E8581A, gambero */
  { k:"crostacei", lab:"Crostacei", svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#E8581A"/><g fill="#fff"><path d="M20 26 Q14 24 12 19 Q13 14 20 13 Q27 14 28 19 Q26 24 20 26Z"/><path d="M20 13 Q18 10 16 9 M20 13 Q22 10 24 9" stroke="#fff" stroke-width="1.5" fill="none"/><path d="M12 19 Q9 18 8 16 M28 19 Q31 18 32 16" stroke="#fff" stroke-width="1.5" fill="none"/><path d="M15 23 Q13 26 12 28 M25 23 Q27 26 28 28" stroke="#fff" stroke-width="1.5" fill="none"/><circle cx="16" cy="16" r="1.2" fill="#E8581A"/><circle cx="24" cy="16" r="1.2" fill="#E8581A"/></g></svg>' },
  /* Glutine — giallo ocra #D4A017, spiga */
  { k:"glutine", lab:"Glutine", svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#C8960C"/><g stroke="#fff" fill="none" stroke-width="1.8"><line x1="20" y1="32" x2="20" y2="10"/><ellipse cx="20" cy="10" rx="3" ry="4.5"/><ellipse cx="15" cy="14" rx="3" ry="4" transform="rotate(-20 15 14)"/><ellipse cx="25" cy="14" rx="3" ry="4" transform="rotate(20 25 14)"/><ellipse cx="14" cy="20" rx="3" ry="4" transform="rotate(-20 14 20)"/><ellipse cx="26" cy="20" rx="3" ry="4" transform="rotate(20 26 20)"/></g></svg>' },
  /* Lupini — giallo senape #C8960C, baccello */
  { k:"lupini", lab:"Lupini", svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#C8960C"/><g fill="#fff"><ellipse cx="16" cy="20" rx="5" ry="7"/><ellipse cx="24" cy="20" rx="5" ry="7"/><rect x="18.5" y="13" width="3" height="14" fill="#C8960C"/></g></svg>' },
  /* Latte — azzurro #4A90D9, bottiglia */
  { k:"latte", lab:"Latte", svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#4A90D9"/><g fill="#fff"><rect x="16" y="9" width="8" height="4" rx="1"/><path d="M14 13 h12 l2 5 v14 a2 2 0 0 1-2 2 H14 a2 2 0 0 1-2-2 V18Z"/><path d="M14 20 h12" stroke="#4A90D9" stroke-width="2" fill="none"/><text x="20" y="30" text-anchor="middle" font-size="7" font-family="Arial" font-weight="bold" fill="#4A90D9">MILK</text></g></svg>' },
  /* Molluschi — turchese #2AACA0, conchiglia */
  { k:"molluschi", lab:"Molluschi", svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#2AACA0"/><g fill="none" stroke="#fff" stroke-width="2"><path d="M20 30 Q10 26 9 18 Q10 10 20 9 Q30 10 31 18 Q30 26 20 30Z"/><path d="M20 9 L20 30"/><path d="M14 11 Q11 18 14 26"/><path d="M26 11 Q29 18 26 26"/></g></svg>' },
  /* Pesce — blu #2A6EBB, pesce */
  { k:"pesce", lab:"Pesce", svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#2A6EBB"/><g fill="#fff"><path d="M9 20 Q15 11 27 20 Q15 29 9 20Z"/><path d="M27 13 L35 20 L27 27Z"/><circle cx="14" cy="18" r="1.8" fill="#2A6EBB"/></g></svg>' },
  /* Sesamo — marrone scuro #7B4F2E, semi */
  { k:"sesamo", lab:"Sesamo", svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#7B4F2E"/><g fill="#fff"><ellipse cx="20" cy="14" rx="3.5" ry="5.5" transform="rotate(-15 20 14)"/><ellipse cx="14" cy="23" rx="3.5" ry="5.5" transform="rotate(10 14 23)"/><ellipse cx="26" cy="23" rx="3.5" ry="5.5" transform="rotate(-10 26 23)"/></g></svg>' },
  /* Senape — giallo vivo #F5C500, fiorellini */
  { k:"senape", lab:"Senape", svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#B8860B"/><g fill="#fff"><circle cx="20" cy="13" r="4.5"/><circle cx="13" cy="24" r="4.5"/><circle cx="27" cy="24" r="4.5"/><circle cx="20" cy="13" r="2" fill="#B8860B"/><circle cx="13" cy="24" r="2" fill="#B8860B"/><circle cx="27" cy="24" r="2" fill="#B8860B"/></g></svg>' },
  /* Sedano — verde #5A8A2E, foglia */
  { k:"sedano", lab:"Sedano", svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#5A8A2E"/><g fill="none" stroke="#fff" stroke-width="2"><line x1="20" y1="31" x2="20" y2="11"/><path d="M20 11 Q12 8 10 15 Q14 14 20 18"/><path d="M20 18 Q28 12 30 18 Q26 17 20 22"/><path d="M20 22 Q12 18 10 24 Q14 22 20 26"/></g></svg>' },
  /* Arachidi — marrone #8B5E3C, arachide */
  { k:"arachidi", lab:"Arachidi", svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#8B5E3C"/><g fill="none" stroke="#fff" stroke-width="2"><ellipse cx="15" cy="23" rx="6" ry="8" transform="rotate(-10 15 23)"/><ellipse cx="25" cy="17" rx="6" ry="8" transform="rotate(-10 25 17)"/><path d="M19 18 Q20 19 21 18" stroke-width="1.5"/></g></svg>' },
  /* Soia — verde oliva #6B8E23, foglia soia */
  { k:"soia", lab:"Soia", svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#6B8E23"/><g fill="none" stroke="#fff" stroke-width="2"><path d="M20 30 Q10 24 11 16 Q14 9 20 10 Q26 9 29 16 Q30 24 20 30Z"/><line x1="20" y1="10" x2="20" y2="30"/><path d="M20 15 Q15 16 13 20"/><path d="M20 20 Q25 19 27 23"/></g></svg>' },
  /* Frutta a guscio — marrone rossiccio #A0522D, noce */
  { k:"frutta_guscio", lab:"Frutta a guscio", svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#A0522D"/><g fill="#fff"><path d="M20 8 Q30 12 30 22 Q30 31 20 32 Q10 31 10 22 Q10 12 20 8Z"/><path d="M20 8 Q20 20 20 32" stroke="#A0522D" stroke-width="2" fill="none"/><path d="M10 22 Q20 19 30 22" stroke="#A0522D" stroke-width="2" fill="none"/></g></svg>' },
  /* SO2/Solfiti — bordeaux #8B1A2E, bottiglia */
  { k:"so2", lab:"SO₂ / Solfiti", svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#8B1A2E"/><g fill="#fff"><rect x="17" y="8" width="6" height="5" rx="1"/><path d="M15 13 Q13 16 13 20 L13 30 Q13 32 20 32 Q27 32 27 30 L27 20 Q27 16 25 13Z"/><text x="20" y="27" text-anchor="middle" font-size="8" font-weight="bold" font-family="Arial" fill="#8B1A2E">SO2</text></g></svg>' },
  /* Uova — giallo dorato #DAA520, uova */
  { k:"uova", lab:"Uova", svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#DAA520"/><g fill="#fff"><ellipse cx="15" cy="22" rx="6" ry="8"/><ellipse cx="25" cy="22" rx="6" ry="8"/></g></svg>' }
];
/* Mappa k → oggetto per lookup veloce */
var ALLERG_MAP = {};
ALLERGENI.forEach(function(a) { ALLERG_MAP[a.k] = a; });

/* Renderizza la pill allergene: pittogramma SVG + nome, usato ovunque */
function allergPill(k, size) {
  var a = ALLERG_MAP[k]; if (!a) return "";
  var px = size || 28;
  return "<span style='display:inline-flex;align-items:center;gap:4px;margin:2px;"
    + "padding:2px 7px 2px 3px;border-radius:4px;border:1px solid var(--line,#e5e7eb);"
    + "font-size:13.5px;white-space:nowrap'>"
    + "<img src=\"data:image/svg+xml;utf8," + encodeURIComponent(a.svg) + "\""
    + " width='" + px + "' height='" + px + "' alt='" + esc(a.lab) + "' style='display:block'>"
    + esc(a.lab) + "</span>";
}
/* Versione per stampa (sfondo bianco, bordo nero, senza CSS vars) */
function allergPillPrint(k) {
  var a = ALLERG_MAP[k]; if (!a) return "";
  return "<span style='display:inline-flex;align-items:center;gap:3px;margin:2px;"
    + "padding:2px 6px 2px 2px;border-radius:3px;border:1px solid #999;font-size:11px'>"
    + "<img src=\"data:image/svg+xml;utf8," + encodeURIComponent(a.svg) + "\""
    + " width='20' height='20' alt='" + esc(a.lab) + "' style='display:block'>"
    + esc(a.lab) + "</span>";
}
const dIT = window.MEDUZA ? window.MEDUZA.dIT : function(s) {
  if (!s) return "—";
  const p = String(s).slice(0,10).split("-");
  return p.length === 3 ? p[2]+"/"+p[1]+"/"+p[0] : s;
};
/* Data e ora dei timestamp (creato, modificato, registro modifiche): MEDUZA.dtIT, che li
   porta all'ora italiana. Senza MEDUZA (test, file aperto a mano) solo la data: un'ora
   presa grezza dal timestamp UTC sarebbe sbagliata di 1-2 ore. */
const dtIT = window.MEDUZA && window.MEDUZA.dtIT ? window.MEDUZA.dtIT : function(s) { return dIT(s); };
/* Data locale in ISO — MEDUZA.isoD, non toISOString(): quello converte in UTC e fra
   mezzanotte e le 2 (l'1 d'inverno) ora italiana dà la data di ieri, e con lei il lotto di ieri. */
const isoD = window.MEDUZA && window.MEDUZA.isoD ? window.MEDUZA.isoD : function(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0")
    + "-" + String(d.getDate()).padStart(2, "0");
};

/* ------------------------------------------------------------------ helper */
function apiFetch(url, opts) {
  return fetch(url, Object.assign({ credentials: "same-origin" }, opts || {}))
    .then(function(r) {
      if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
      if (!r.ok) return r.json().then(function(j) {
        throw new Error(j && j.errore ? j.errore : "errore server " + r.status);
      });
      return r.json();
    });
}

function spinner() {
  return "<div class='p' style='padding:32px;text-align:center'>Carico…</div>";
}

function erroreHtml(msg) {
  return "<div class='card' style='color:#c0392b;padding:16px'>" + esc(msg) + "</div>";
}

/* Banner di avviso inline nel form — usato da agganciForm e agganciIngHandler.
   messaggio: HTML, onForza: callback se l'utente clicca "Modifica comunque" */
function mostraWarn(messaggio, onForza) {
  var warnEl = document.getElementById("tr-warn");
  if (!warnEl) return;
  warnEl.innerHTML = "⚠ " + messaggio
    + " <button id='tr-warn-forza' style='margin-left:10px;font:inherit;border:1px solid var(--bad);"
    + "border-radius:4px;padding:2px 10px;background:none;color:var(--bad);cursor:pointer;"
    + "font-size:13.5px'>Modifica comunque</button>"
    + " <button id='tr-warn-chiudi' style='margin-left:6px;font:inherit;border:none;"
    + "background:none;color:var(--bad);cursor:pointer;font-size:18px;line-height:1;opacity:.7'>✕</button>";
  warnEl.style.display = "block";
  document.getElementById("tr-warn-forza").onclick = function() {
    warnEl.style.display = "none";
    onForza();
  };
  document.getElementById("tr-warn-chiudi").onclick = function() {
    warnEl.style.display = "none";
  };
}

/* Formatta data YYYY-MM-DD → gg/mm/aaaa per display */
function fData(s) { return dIT(s); }

/* Modalità di conservazione e abbattimento di una scheda (06/10). Tre modalità: +2, -18 e
 * temperatura ambiente ("amb"). L'abbattimento è una scelta per il +2, obbligato per il -18,
 * escluso a temperatura ambiente — la stessa regola di normConservazione nelle API, che resta
 * l'ultima parola. Le API mandano `abbattimento` già risolto anche per le schede vecchie. */
function consDi(sc) {
  var c = sc && sc.conservazione;
  var cons = c === "-18" ? "-18" : c === "amb" ? "amb" : "+2";
  var abb = cons === "-18" ? true : cons === "amb" ? false : !!(sc && sc.abbattimento);
  return { cons: cons, abb: abb };
}
var CONS_TESTO = { "+2": "+2°C", "-18": "-18°C", "amb": "T. ambiente" };
/* Bottone della modalità nel form, scelto o no */
function stileCons(on) {
  return "display:inline-flex;align-items:center;gap:6px;cursor:pointer;padding:6px 14px;border-radius:6px;"
    + "font-size:14.5px;font-weight:600;user-select:none;transition:border .1s;"
    + (on ? "border:2px solid var(--acc);background:rgba(88,166,255,.13);color:var(--tx)"
          : "border:2px solid var(--line);background:var(--panel);color:var(--tx2)");
}
function notaAbb(cons) {
  return cons === "-18" ? "(obbligatorio a -18°C: si abbatte prima di congelare)"
    : cons === "amb" ? "(non previsto a temperatura ambiente)"
    : "(scegli se il preparato a +2°C passa dall'abbattitore)";
}
function consPill(sc) {
  var k = consDi(sc);
  var col = k.cons === "-18" ? ["rgba(88,166,255,.15)", "var(--acc)", "rgba(88,166,255,.3)"]
    : k.cons === "amb" ? ["rgba(210,153,34,.15)", "var(--warn)", "rgba(210,153,34,.3)"]
    : ["rgba(63,185,80,.15)", "var(--ok)", "rgba(63,185,80,.3)"];
  return "<span style='display:inline-block;padding:2px 7px;border-radius:4px;font-size:12.5px;font-weight:600;"
    + "background:" + col[0] + ";color:" + col[1] + ";border:1px solid " + col[2] + "'>" + CONS_TESTO[k.cons] + "</span>"
    + (k.abb ? "<div style='font-size:12.5px;color:var(--tx2);margin-top:2px;white-space:nowrap'>abbattuto</div>" : "");
}

/* Calcola il prossimo identificativo di lotto disponibile per un dato nome e data.
 * Se non ci sono lotti per quella data/nome restituisce "026-23-09, NOME".
 * Se ci sono già N lotti per quella stessa data (es. base, (2), (3)... (7)), restituisce "(8)". */
function calcolaProssimoLotto(nome, dataPrep) {
  if (!nome || !dataPrep) return "";
  var aaa = dataPrep.slice(1, 4);
  var gg  = dataPrep.slice(8, 10);
  var mm  = dataPrep.slice(5, 7);
  var nUp = (nome || "").toUpperCase().replace(/[^A-Z0-9\s]/g, "").replace(/\s+/g, " ").trim();
  if (!aaa || !gg || !mm || !nUp) return "";
  var base = aaa + "-" + gg + "-" + mm + ", " + nUp;

  var s = V._trStato;
  var schede = (s && s.schede) || [];
  var lottiEsistenti = new Set();
  schede.forEach(function(sc) {
    if (sc.lotto_interno) lottiEsistenti.add(sc.lotto_interno.trim());
  });

  if (!lottiEsistenti.has(base)) return base;
  for (var i = 2; i <= 999; i++) {
    var cand = base + " (" + i + ")";
    if (!lottiEsistenti.has(cand)) return cand;
  }
  return base + " (" + Date.now() + ")";
}

/* ============================================================ LISTA SCHEDE */
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.tracciabilita = () => { if (V._trStato) V._trStato.q = ""; };
V.tracciabilita = function () {
  /* Stato locale della vista: filtri correnti */
  var _stato = V._trStato = V._trStato || {
    dal: "", al: "", q: "", pagina: 1,
    schede: null, totale: 0, errore: null, caricando: false,
    vistaForm: false, idForm: null,
    _rngKey: ""   /* chiave del range globale all'ultimo caricamento */
  };

  /* Sincronizza il range con il selettore globale ogni volta che si entra nella vista.
     Se il range globale è cambiato rispetto all'ultimo caricamento, resetta le schede
     così parte un nuovo fetch con le date aggiornate. L'utente può poi affinare
     manualmente i filtri Dal/Al senza che un cambio di tab li sovrascriva.
     Nota: usa window.MEDUZA e non M (M è definito in views2.js, fuori da questo scope). */
  if (!_stato.vistaForm) {
    var _WM = window.MEDUZA;
    if (_WM) {
      /* Se l'utente seleziona un preset (Giorno, 7 gg, 30 gg, Trimestre, Semestre, 12 mesi, Tutto)
         oppure imposta un intervallo personalizzato Da/A nel pannello date superiore,
         la tracciabilità filtra e mostra solo i preparati compresi nel range. */
      var custRng = _WM.getCustom && _WM.getCustom();
      var rGlob = custRng || (_WM.range && _WM.range(0));
      var isAll = !custRng && _WM.getPer && _WM.getPer() === "all";

      var dDal = (isAll || !rGlob || rGlob.from === "9999-12-31") ? "" : rGlob.from;
      /* Per la tracciabilità il limite superiore è sempre aperto: i preparati
         possono avere data_prep nel futuro (es. schede pianificate) e devono
         comparire già con i preset Giorno / 7 gg / ecc. */
      var dAl  = "";
      var rngKey = isAll ? "all" : (dDal + "/" + dAl);

      if (rngKey !== _stato._rngKey) {
        _stato.dal     = dDal;
        _stato.al      = dAl;
        _stato.schede  = null;
        _stato._rngKey = rngKey;
      }
    }
  }

  function contenuto() {
    var s = V._trStato;

    if (s.vistaForm) {
      return formScheda(s.idForm);
    }

    var h = "<div class='sh'>Registro tracciabilità<span class='mod'>HACCP · Mod 9.01</span></div>";
    h += "<div class='sd'>Schede di preparazione con materie prime e lotti fornitore.</div>";

    /* Barra filtri — Dal/Al rimossi: il range viene dal selettore globale di periodo */
    h += "<div class='card' style='display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end'>";
    h += "<div style='flex:1;min-width:160px'><label style='font-size:13.5px;color:var(--tx2)'>Cerca prodotto</label><br>"
      + "<input type='text' id='tr-q' value='" + esc(s.q) + "' placeholder='es. Brodo' style='width:100%;box-sizing:border-box;font:inherit;border:1px solid var(--line);border-radius:6px;padding:5px 8px;background:var(--panel);color:var(--tx)'></div>";
    h += "<div style='display:flex;gap:6px;padding-bottom:1px'>"
      + "<button id='tr-cerca' style='font:inherit;border:1px solid var(--line);border-radius:6px;padding:6px 14px;background:var(--panel2);color:var(--tx);cursor:pointer'>Cerca</button>"
      + "<button id='tr-abbatt' title='Scheda di controllo prodotti abbattuti e stoccati, da stampare' style='font:inherit;border:1px solid var(--acc);border-radius:6px;padding:6px 14px;background:rgba(88,166,255,.08);color:var(--acc);cursor:pointer'>🧊 Scheda abbattimento</button>"
      + (SCRIVE ? "<button id='tr-nuova' style='font:inherit;border:0;border-radius:6px;padding:6px 14px;background:var(--acc);color:var(--su-acc,#06101d);font-weight:600;cursor:pointer'>+ Nuova scheda</button>" : "")
      + "</div>";
    h += "</div>";

    if (s.caricando) {
      h += spinner();
    } else if (s.errore) {
      h += erroreHtml(s.errore);
    } else if (!s.schede) {
      h += "<div class='p' style='padding:24px;text-align:center'>" + (SCRIVE
        ? "Usa i filtri e clicca Cerca, oppure clicca <b>Nuova scheda</b> per iniziare."
        : "Usa i filtri e clicca Cerca.") + "</div>";
    } else if (!s.schede.length) {
      h += "<div class='p' style='padding:24px;text-align:center'>Nessuna scheda trovata. " + (SCRIVE ? "<button id='tr-nuova2' style='font:inherit;border:0;border-radius:6px;padding:5px 12px;background:var(--acc);color:var(--su-acc,#06101d);font-weight:600;cursor:pointer'>Crea la prima scheda</button>" : "") + "</div>";
    } else {
      /* Separa:
         1. PRO-FORMA / RICETTARIO (l'ultima versione di ogni prodotto univoco per nome)
         2. STORICO COMPLETO (tutte le schede/lotti creati nel tempo) */
      var perNome = new Map();
      s.schede.forEach(function(sc) {
        var kNome = (sc.nome || "").trim().toUpperCase();
        if (!perNome.has(kNome)) {
          perNome.set(kNome, { ultima: sc, conteggio: 1, tutte: [sc] });
        } else {
          var item = perNome.get(kNome);
          item.conteggio++;
          item.tutte.push(sc);
        }
      });
      var proFormaList = Array.from(perNome.values()).map(function(x) {
        return Object.assign({}, x.ultima, { _numVersioni: x.conteggio });
      });

      /* Helper per generare riga di tabella */
      function renderRigaScheda(sc, isProForma) {
        var all = sc.allergeni && sc.allergeni.length
          ? "<details style='cursor:pointer' onclick='event.stopPropagation()'><summary style='list-style:none;font-size:13.5px;color:var(--tx2);white-space:nowrap'>"
            + sc.allergeni.length + " allergen" + (sc.allergeni.length === 1 ? "e" : "i") + " ▾"
            + "</summary><div style='display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;margin-top:4px'>"
            + sc.allergeni.map(function(k) { return allergPill(k, 20); }).join("")
            + "</div></details>"
          : "<span class='p' style='font-size:13.5px'>—</span>";
        var tdS = "padding:10px 8px;vertical-align:middle";
        var trStyle = "border-bottom:1px solid var(--line);cursor:pointer";

        return "<tr data-tr-apri='" + sc.id + "' style='" + trStyle + "'>"
          + "<td data-lab='Prodotto' style='" + tdS + ";font-weight:600'>" + esc(sc.nome) + "</td>"
          + "<td data-lab='Ultimo lotto' style='" + tdS + "'><code style='font-size:13.5px'>" + esc(sc.lotto_interno) + "</code></td>"
          + "<td data-lab='Data prep.' style='" + tdS + ";white-space:nowrap'>" + fData(sc.data_prep) + "</td>"
          + "<td data-lab='Conservazione' style='" + tdS + ";white-space:nowrap'>" + consPill(sc) + "</td>"
          + "<td data-lab='Allergeni' style='" + tdS + "'>" + all + "</td>"
          + "<td data-lab='Azioni' style='" + tdS + ";max-width:230px'>"
          + (SCRIVE ? "<button data-tr-replica='" + sc.id + "' title='Prepara di nuovo aggiornando data e lotto' style='font:inherit;border:1px solid var(--acc);border-radius:5px;padding:4px 12px;background:rgba(88,166,255,.12);color:var(--acc);font-weight:600;cursor:pointer;margin-right:6px' onclick='event.stopPropagation()'>+ Rifai preparato</button>" : "")
          + "<button data-tr-stampa='" + sc.id + "' style='font:inherit;border:1px solid var(--line);border-radius:5px;padding:4px 10px;background:none;color:var(--tx2);cursor:pointer;margin-right:4px' onclick='event.stopPropagation()'>Stampa</button>"
          + "<button data-tr-etichetta='" + sc.id + "' title='Etichetta da applicare sul contenitore' style='font:inherit;border:1px solid var(--line);border-radius:5px;padding:4px 10px;background:none;color:var(--tx2);cursor:pointer;margin-right:4px' onclick='event.stopPropagation()'>Etichetta</button>"
          + (SCRIVE ? "<button data-tr-elimina-id='" + sc.id + "' title='Elimina questa scheda' style='font:inherit;border:1px solid var(--bad);border-radius:5px;padding:4px 8px;background:none;color:var(--bad);cursor:pointer' onclick='event.stopPropagation()'>🗑</button>" : "")
          + "</td></tr>";
      }

      /* SEZIONE 1: PRO-FORMA / RICETTE PRINCIPALI */
      var thStatic = "";
      h += "<div style='margin-top:14px;margin-bottom:8px;font-size:14.5px;font-weight:600;color:var(--tx);display:flex;align-items:center;gap:6px'>"
        + "📋 <span>RICETTARIO BASE (" + proFormaList.length + ")</span>"
        + "<span style='font-weight:400;font-size:13.5px;color:var(--tx2)'>— Clicca su \"+ Rifai preparato\" per creare un nuovo lotto con data aggiornata</span>"
        + "</div>";

      h += "<div class='tw'><table class='rsp' style='border-collapse:collapse'><thead><tr>"
        + "<th style='" + thStatic + "'>Nome preparato</th>"
        + "<th style='" + thStatic + "'>Ultimo lotto generato</th>"
        + "<th style='" + thStatic + "'>Ultima<br>preparazione</th>"
        + "<th style='" + thStatic + "'>Conserv.</th>"
        + "<th style='" + thStatic + "'>Allergeni</th>"
        + "<th style='" + thStatic + "'></th>"
        + "</tr></thead><tbody>"
        + proFormaList.map(function(sc) { return renderRigaScheda(sc, true); }).join("")
        + "</tbody></table></div>";

      /* SEZIONE 2: STORICO TUTTI I PREPARATI (ESPANDIBILE / DETAILS) */
      var sortCol = s.sortCol || "data";
      var sortDir = s.sortDir || "desc";
      var schedeOrd = s.schede.slice().sort(function(a, b) {
        var va, vb;
        if (sortCol === "lotto")   { va = a.lotto_interno || ""; vb = b.lotto_interno || ""; }
        else if (sortCol === "nome") { va = a.nome || ""; vb = b.nome || ""; }
        else if (sortCol === "data") { va = a.data_prep || ""; vb = b.data_prep || ""; }
        else if (sortCol === "ing")  { va = a.num_ingredienti || 0; vb = b.num_ingredienti || 0; }
        else { va = ""; vb = ""; }
        var cmp = va < vb ? -1 : va > vb ? 1 : 0;
        return sortDir === "asc" ? cmp : -cmp;
      });

      function thSort(col, lab) {
        var attivo = sortCol === col;
        var freccia = attivo ? (sortDir === "asc" ? " ▲" : " ▼") : " ⇅";
        return "<th data-tr-sort='" + col + "' style='cursor:pointer;user-select:none'>"
          + lab + "<span style='font-size:12.5px;margin-left:4px;opacity:" + (attivo ? "1" : ".35") + ";color:" + (attivo ? "var(--acc)" : "inherit") + "'>" + freccia + "</span></th>";
      }

      h += "<details open style='margin-top:24px;border:1px solid var(--line);border-radius:8px;background:var(--panel2);padding:10px 14px'>"
        + "<summary style='cursor:pointer;font-weight:600;font-size:14.5px;color:var(--tx);user-select:none'>"
        + "🗄️ Storico completo di tutti i lotti preparati (" + s.schede.length + " schede salvate)"
        + "</summary>"
        + "<div style='margin-top:12px;overflow-x:auto'>"
        + "<table class='rsp' style='border-collapse:collapse'><thead><tr>"
        + thSort("lotto", "Lotto interno")
        + thSort("nome",  "Prodotto")
        + thSort("data",  "Data prep.")
        + "<th style='" + thStatic + "'>Conserv.</th>"
        + "<th style='" + thStatic + "'>Allergeni</th>"
        + "<th style='" + thStatic + "'>Ultima modifica</th>"
        + "<th style='" + thStatic + "'></th>"
        + "</tr></thead><tbody>"
        + schedeOrd.map(function(sc) {
          /* Allergeni: <details> che stoppa propagazione sul summary
             così click sulla freccia ▾ mostra le pill senza aprire la scheda */
          var allCell = sc.allergeni && sc.allergeni.length
            ? "<details style='cursor:pointer' onclick='event.stopPropagation()'>"
              + "<summary style='list-style:none;font-size:13.5px;color:var(--tx2);white-space:nowrap'>"
              + sc.allergeni.length + " allergen" + (sc.allergeni.length === 1 ? "e" : "i") + " ▾"
              + "</summary>"
              + "<div style='display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;margin-top:4px'>"
              + sc.allergeni.map(function(k) { return allergPill(k, 20); }).join("")
              + "</div></details>"
            : "<span style='font-size:13.5px;color:var(--tx2)'>—</span>";
          var tdS = "padding:10px 8px;vertical-align:middle";
          return "<tr data-tr-apri='" + sc.id + "' style='border-bottom:1px solid var(--line);cursor:pointer'>"
            + "<td data-lab='Lotto' style='" + tdS + "'><code style='font-size:13.5px'>" + esc(sc.lotto_interno) + "</code></td>"
            + "<td data-lab='Prodotto' style='" + tdS + ";font-weight:600'>" + esc(sc.nome) + "</td>"
            + "<td data-lab='Data' style='" + tdS + ";white-space:nowrap'>" + fData(sc.data_prep) + "</td>"
            + "<td data-lab='Conservazione' style='" + tdS + ";white-space:nowrap'>" + consPill(sc) + "</td>"
            + "<td data-lab='Allergeni' style='" + tdS + "'>" + allCell + "</td>"
            + "<td data-lab='Ultima modifica' style='" + tdS + ";white-space:nowrap;font-size:13.5px'>"
            + (sc.modificato_da
                ? esc(sc.modificato_da) + "<br><span style='color:var(--tx2)'>"
                  + esc(sc.modificato ? dtIT(String(sc.modificato)) : "") + "</span>"
                : "<span style='color:var(--tx2)'>—</span>") + "</td>"
            + "<td data-lab='Azioni' style='" + tdS + ";max-width:230px'>"
            + "<button data-tr-stampa='" + sc.id + "' style='font:inherit;border:1px solid var(--line);border-radius:5px;padding:3px 10px;background:none;color:var(--tx2);cursor:pointer;margin-right:4px' onclick='event.stopPropagation()'>Stampa</button>"
            + "<button data-tr-etichetta='" + sc.id + "' title='Etichetta da applicare sul contenitore' style='font:inherit;border:1px solid var(--line);border-radius:5px;padding:3px 10px;background:none;color:var(--tx2);cursor:pointer;margin-right:4px' onclick='event.stopPropagation()'>Etichetta</button>"
            + (SCRIVE ? "<button data-tr-elimina-id='" + sc.id + "' title='Elimina questa scheda' style='font:inherit;border:1px solid var(--bad);border-radius:5px;padding:3px 8px;background:none;color:var(--bad);cursor:pointer' onclick='event.stopPropagation()'>🗑</button>" : "")
            + "</td></tr>";
        }).join("")
        + "</tbody></table></div></details>";
    }

    return h;
  }

  return {
    html: contenuto(),
    after: function() {
      var sec = document.getElementById("s-tracciabilita");
      if (!sec) return;

      function ridisegna() {
        sec.innerHTML = contenuto();
        agganciHandlers();
      }

      function cerca() {
        var qEl = document.getElementById("tr-q");
        var s = V._trStato;
        /* dal/al vengono dal selettore globale, già in s.dal/s.al */
        s.q = qEl ? qEl.value : s.q;
        s.pagina = 1;
        s.caricando = true;
        s.errore = null;
        ridisegna();

        var url = "/api/preparazioni?pagina=1";
        if (s.dal) url += "&dal=" + encodeURIComponent(s.dal);
        if (s.al)  url += "&al="  + encodeURIComponent(s.al);
        if (s.q)   url += "&q="   + encodeURIComponent(s.q);

        apiFetch(url)
          .then(function(d) {
            s.schede = d.schede || [];
            s.totale = d.totale || 0;
            s.caricando = false;
            ridisegna();
          })
          .catch(function(e) {
            s.caricando = false;
            s.errore = e.message;
            ridisegna();
          });
      }

      function apriForm(id, replicaDaId) {
        V._trStato.vistaForm = true;
        V._trStato.idForm = id || null;
        V._trStato.datiForm = null;
        ridisegna();
        var idDaCaricare = id || replicaDaId;
        if (idDaCaricare) {
          apiFetch("/api/preparazione?id=" + idDaCaricare)
            .then(function(d) {
              var sc = d.scheda;
              if (replicaDaId) {
                /* Modalità replica (pro-forma):
                   imposta la data a oggi, azzera l'ID (nuova scheda) e ricalcola il lotto interno con progressivo corretto */
                var oggi = isoD(new Date());
                sc.data_prep = oggi;
                sc.lotto_interno = calcolaProssimoLotto(sc.nome, oggi);
                V._trStato.idForm = null; /* crea nuova scheda */
              }
              V._trStato.datiForm = sc;
              sec.innerHTML = contenuto();
              agganciHandlers();
            })
            .catch(function(e) {
              V._trStato.erroreForm = e.message;
              sec.innerHTML = contenuto();
              agganciHandlers();
            });
        }
      }

      function agganciHandlers() {
        sec.querySelectorAll("[data-tr-sort]").forEach(function(th) {
          th.onclick = function() {
            var col = th.dataset.trSort;
            var s = V._trStato;
            if (s.sortCol === col) {
              s.sortDir = s.sortDir === "asc" ? "desc" : "asc";
            } else {
              s.sortCol = col;
              s.sortDir = col === "data" ? "desc" : "asc"; /* data: default discendente */
            }
            sec.innerHTML = contenuto();
            agganciHandlers();
          };
        });

        var btnCerca = document.getElementById("tr-cerca");
        if (btnCerca) btnCerca.onclick = cerca;

        /* Il foglio parte dagli ultimi 7 giorni: è un registro di cucina, non un archivio.
           Il periodo si cambia nel foglio stesso. */
        var btnAbb = document.getElementById("tr-abbatt");
        if (btnAbb) btnAbb.onclick = function() { stampaAbbattimento(); };

        var btnNuova = document.getElementById("tr-nuova");
        if (btnNuova) btnNuova.onclick = function() { apriForm(null); };

        var btnNuova2 = document.getElementById("tr-nuova2");
        if (btnNuova2) btnNuova2.onclick = function() { apriForm(null); };

        /* La riga apre la scheda solo se il click non nasce da un controllo DENTRO la riga
           (bottoni, <details> degli allergeni): così un bottone nuovo senza stopPropagation
           non riapre il bug. Il contains conta: il registro completo sta tutto dentro un
           <details>, e un closest() senza limite bloccherebbe ogni sua riga. */
        sec.querySelectorAll("[data-tr-apri]").forEach(function(b) {
          b.onclick = function(e) {
            var ctl = e.target.closest && e.target.closest("button, a, input, select, textarea, label, details");
            if (ctl && b.contains(ctl)) return;
            apriForm(Number(b.dataset.trApri));
          };
        });

        /* stopPropagation su tutti i bottoni dentro la riga: assegnare onclick rimpiazza
           quello inline del markup, e senza il click risalirebbe alla riga aprendo anche
           la scheda. Su "Rifai" la scheda vecchia arrivava per ultima e rimetteva la sua
           data e il suo lotto nel form nuovo. */
        sec.querySelectorAll("[data-tr-replica]").forEach(function(b) {
          b.onclick = function(e) { e.stopPropagation(); apriForm(null, Number(b.dataset.trReplica)); };
        });

        sec.querySelectorAll("[data-tr-stampa]").forEach(function(b) {
          b.onclick = function(e) { e.stopPropagation(); stampaScheda(Number(b.dataset.trStampa)); };
        });

        sec.querySelectorAll("[data-tr-etichetta]").forEach(function(b) {
          b.onclick = function(e) { e.stopPropagation(); stampaEtichetta(Number(b.dataset.trEtichetta)); };
        });

        sec.querySelectorAll("[data-tr-elimina-id]").forEach(function(b) {
          b.onclick = function(e) {
            e.stopPropagation();   /* prima del confirm: vale anche se si annulla */
            var idDaElim = Number(b.dataset.trEliminaId);
            if (!confirm("Eliminare questa scheda di preparazione dal registro? L'operazione non è reversibile.")) return;
            b.disabled = true;
            apiFetch("/api/preparazione?id=" + idDaElim, { method: "DELETE" })
              .then(function() {
                var s = V._trStato;
                /* Rimuove la scheda dall'array in memoria e ridisegna subito,
                   senza un nuovo fetch — evita il flash di stato "caricando". */
                if (s.schede) {
                  s.schede = s.schede.filter(function(sc) { return sc.id !== idDaElim; });
                }
                ridisegna();
              })
              .catch(function(e) {
                b.disabled = false;
                alert("Errore eliminazione: " + e.message);
              });
          };
        });

        /* Aggancia il form se visibile (apriForm serve al bottone "Replica") */
        agganciForm(apriForm);
      }

      /* Schede non ancora caricate (prima apertura o range cambiato): parte il fetch */
      if (!V._trStato.schede && !V._trStato.caricando) {
        cerca();
        return; /* ridisegna e riaggancia da cerca() */
      }

      agganciHandlers();
    }
  };
};

/* ============================================================ FORM SCHEDA */
function formScheda(id) {
  var s = V._trStato;
  var sc = s.datiForm;
  var caricando = id && !sc && !s.erroreForm;
  var errForm = s.erroreForm || null;

  var h = "<div class='sh'>" + (!SCRIVE ? "Scheda (sola lettura)" : id ? "Modifica scheda" : "Nuova scheda")
    + "<span class='mod'>HACCP</span></div>";

  if (caricando) return h + spinner();
  if (errForm) return h + erroreHtml(errForm);

  var nome        = sc ? sc.nome         : "";
  var dataPrep    = sc ? sc.data_prep    : isoD(new Date());
  var lotto       = sc ? sc.lotto_interno : "";
  var consK       = consDi(sc);
  var consSc      = consK.cons;
  var note        = sc ? (sc.note || "")  : "";
  var allergeniSc = sc ? (sc.allergeni || []) : [];
  var ingredienti = sc ? (sc.ingredienti || []) : [];

  if (!SCRIVE) h += "<div class='sd'>Il tuo livello può consultare e stampare le schede, non modificarle.</div>";
  /* Chi ha toccato per ultimo questa scheda (D-074). Sta in ALTO e non in fondo: su un
     registro HACCP "chi l'ha compilata" e "chi l'ha cambiata dopo" sono la prima domanda di
     un controllo, non un dettaglio. Il pulsante apre l'elenco completo delle modifiche. */
  if (sc && id) h += firmaScheda(sc);
  h += "<div class='card'>";
  if (!SCRIVE) h += "<fieldset disabled style='border:0;margin:0;padding:0;min-width:0'>";
  h += "<div style='display:flex;flex-wrap:wrap;gap:14px;margin-bottom:14px'>";
  h += "<div style='flex:2;min-width:200px'><label style='font-size:13.5px;color:var(--tx2)'>Nome preparato *</label><br>"
    + "<input id='tr-nome' type='text' value='" + esc(nome) + "' placeholder='es. Brodo di pesce' "
    + "style='width:100%;box-sizing:border-box;font:inherit;border:1px solid var(--line);border-radius:6px;padding:6px 10px;background:var(--panel);color:var(--tx)'></div>";
  h += "<div style='flex:1;min-width:130px'><label style='font-size:13.5px;color:var(--tx2)'>Data preparazione *</label><br>"
    + "<input id='tr-data' type='date' value='" + esc(dataPrep) + "' "
    + "style='font:inherit;border:1px solid var(--line);border-radius:6px;padding:6px 10px;background:var(--panel);color:var(--tx)'></div>";
  h += "<div style='flex:2;min-width:200px'><label style='font-size:13.5px;color:var(--tx2)'>Lotto interno (auto-generato, modificabile)</label><br>"
    + "<input id='tr-lotto' type='text' value='" + esc(lotto) + "' placeholder='026-20-09, NOME PRODOTTO' "
    + "style='width:100%;box-sizing:border-box;font:inherit;border:1px solid var(--line);border-radius:6px;padding:6px 10px;background:var(--panel);color:var(--tx);font-family:monospace'></div>";
  h += "</div>";
  /* Conservazione (+2°C, -18°C, temperatura ambiente) e abbattimento (06/10): l'abbattimento
     non è più solo del -18. Per il +2 si sceglie; per il -18 è obbligato, per l'ambiente
     escluso — la casella lo mostra spuntata o spenta, e le API applicano comunque la regola. */
  h += "<div style='margin-bottom:14px'>"
    + "<label style='font-size:13.5px;color:var(--tx2);display:block;margin-bottom:6px'>Modalità di conservazione *</label>"
    + "<div style='display:flex;flex-wrap:wrap;gap:10px;align-items:center'>"
    + [["+2", "p2", "❄️ a +2°C"], ["-18", "m18", "🧊 a -18°C"], ["amb", "amb", "🌡️ a temperatura ambiente"]].map(function(o) {
        return "<label id='tr-lbl-cons-" + o[1] + "' data-cons='" + o[0] + "' style='" + stileCons(consSc === o[0]) + "'>"
          + "<input type='radio' name='tr-cons' id='tr-cons-" + o[1] + "' value='" + o[0] + "'" + (consSc === o[0] ? " checked" : "")
          + " style='display:none'>" + o[2] + "</label>";
      }).join("")
    + "</div>"
    + "<label id='tr-lbl-abb' style='display:inline-flex;align-items:center;gap:8px;margin-top:10px;font-size:14.5px;cursor:pointer'>"
    + "<input type='checkbox' id='tr-abb'" + (consK.abb ? " checked" : "") + (consSc !== "+2" ? " disabled" : "") + ">"
    + "<span>Passa dall'abbattimento</span>"
    + "<span id='tr-abb-nota' style='font-size:13.5px;color:var(--tx2)'>" + notaAbb(consSc) + "</span></label>"
    + "</div>";

  h += "<div style='margin-bottom:14px'><label style='font-size:13.5px;color:var(--tx2)'>Note</label><br>"
    + "<textarea id='tr-note' rows='2' style='width:100%;box-sizing:border-box;font:inherit;border:1px solid var(--line);border-radius:6px;padding:6px 10px;background:var(--panel);color:var(--tx);resize:vertical'>"
    + esc(note) + "</textarea></div>";

  /* Allergeni UE (Reg. 1169/2011) */
  /* Banner di avviso per deselezione allergene da preparato — nascosto di default */
  h += "<div id='tr-warn' style='display:none;margin-bottom:10px;padding:10px 14px;"
    + "background:rgba(248,81,73,.1);border:1px solid var(--bad);border-radius:6px;"
    + "font-size:14.5px;color:var(--bad)'></div>";
  h += "<div style='margin-bottom:6px'><label style='font-size:13.5px;color:var(--tx2)'>Allergeni del piatto finito <span style='font-size:12.5px'>(Reg. UE 1169/2011)</span></label></div>"
    + "<div style='display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px'>"
    + ALLERGENI.map(function(a) {
        var sel = allergeniSc.indexOf(a.k) >= 0;
        /* Stile "selezionato": bordo acc pieno + sfondo acc tenue.
           Lo stesso stile viene applicato/rimosso dal toggle onclick. */
        var stileSel  = "border:2px solid var(--acc);background:rgba(88,166,255,.13);color:var(--tx)";
        var stileOff  = "border:2px solid var(--line);background:var(--panel);color:var(--tx2)";
        var img = "<img src=\"data:image/svg+xml;utf8," + encodeURIComponent(a.svg) + "\""
          + " width='26' height='26' alt='" + esc(a.lab) + "' style='display:block'>";
        return "<label data-allerg-sel='" + (sel ? "1" : "0") + "' style='display:inline-flex;align-items:center;gap:5px;cursor:pointer;"
          + "padding:4px 10px 4px 5px;border-radius:6px;font-size:13.5px;user-select:none;transition:border .1s;"
          + (sel ? stileSel : stileOff) + "'>"
          + "<input type='checkbox' class='tr-allerg' value='" + esc(a.k) + "'"
          + (sel ? " checked" : "") + " style='display:none'>"
          + img + esc(a.lab) + "</label>";
      }).join("")
    + "</div>";

  h += "</div>";

  /* Ingredienti */
  h += "<div class='card'>";
  h += "<h3 style='margin:0 0 12px'>Materie prime <span style='font-weight:400;color:var(--tx2);font-size:14.5px'>— aggiungi gli ingredienti usati</span></h3>";

  /* Suggeritore: ricerca per prodotto + fornitore + range date (opzionali) */
  h += "<div style='position:relative;margin-bottom:14px'>"
    + "<div style='display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end'>"
    + "<div style='display:flex;flex-direction:column;gap:2px;flex:2;min-width:180px'>"
    + "<label style='font-size:12.5px;color:var(--tx2);font-weight:600;letter-spacing:.04em'>PRODOTTO</label>"
    + "<input id='tr-ing-q' type='text' placeholder='es. calamaro, olio, farina…' "
    + "style='font:inherit;border:1px solid var(--line);border-radius:6px;padding:6px 10px;background:var(--panel);color:var(--tx)'>"
    + "</div>"
    + "<div style='display:flex;flex-direction:column;gap:2px;flex:1;min-width:120px'>"
    + "<label style='font-size:12.5px;color:var(--tx2);font-weight:600;letter-spacing:.04em'>FORNITORE</label>"
    + "<input id='tr-ing-forn' type='text' placeholder='es. DAC, Lepore…' "
    + "style='font:inherit;border:1px solid var(--line);border-radius:6px;padding:6px 10px;background:var(--panel);color:var(--tx)'>"
    + "</div>"
    + "<div style='display:flex;flex-direction:column;gap:2px'>"
    + "<label style='font-size:12.5px;color:var(--tx2);font-weight:600;letter-spacing:.04em'>DAL</label>"
    + "<input id='tr-ing-dal' type='date' "
    + "style='font:inherit;border:1px solid var(--line);border-radius:6px;padding:6px 8px;background:var(--panel);color:var(--tx)'>"
    + "</div>"
    + "<div style='display:flex;flex-direction:column;gap:2px'>"
    + "<label style='font-size:12.5px;color:var(--tx2);font-weight:600;letter-spacing:.04em'>AL</label>"
    + "<input id='tr-ing-al' type='date' "
    + "style='font:inherit;border:1px solid var(--line);border-radius:6px;padding:6px 8px;background:var(--panel);color:var(--tx)'>"
    + "</div>"
    + "</div>"
    + "<div style='font-size:12.5px;color:var(--tx2);margin-top:4px'>Default: ultimi 365 giorni. Imposta le date per cercare oltre.</div>"
    + "<div id='tr-sug' style='display:none;position:absolute;top:100%;left:0;right:0;margin-top:4px;background:var(--panel);border:1px solid var(--line);border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,0.5);z-index:9999;max-height:260px;overflow-y:auto'></div>"
    + "</div>";

  /* Tabella ingredienti */
  h += "<div id='tr-ing-lista'>" + renderIngredienti(ingredienti) + "</div>";
  if (SCRIVE) h += "<button id='tr-ing-add' style='font:inherit;border:1px solid var(--line);border-radius:6px;padding:5px 12px;background:none;color:var(--tx2);cursor:pointer;margin-top:6px'>+ Aggiungi riga manuale</button>";
  else h += "</fieldset>";
  h += "</div>";

  /* Bottoni azione */
  h += "<div style='display:flex;gap:10px;margin-top:4px;flex-wrap:wrap'>";
  if (SCRIVE) h += "<button id='tr-salva' style='font:inherit;border:0;border-radius:6px;padding:8px 20px;background:var(--acc);color:var(--su-acc,#06101d);font-weight:600;cursor:pointer'>"
    + (id ? "Salva modifiche" : "Crea scheda") + "</button>";
  if (id) {
    if (SCRIVE) h += "<button id='tr-replica-form' style='font:inherit;border:1px solid var(--acc);border-radius:6px;padding:8px 16px;background:rgba(88,166,255,.08);color:var(--acc);cursor:pointer'>Replica (nuova scheda)</button>";
    h += "<button id='tr-stampa-form' style='font:inherit;border:1px solid var(--line);border-radius:6px;padding:8px 16px;background:none;color:var(--tx2);cursor:pointer'>Stampa scheda</button>";
    h += "<button id='tr-etichetta-form' style='font:inherit;border:1px solid var(--line);border-radius:6px;padding:8px 16px;background:none;color:var(--tx2);cursor:pointer'>Stampa etichetta</button>";
    if (SCRIVE) h += "<button id='tr-elimina' style='font:inherit;border:1px solid #c0392b;border-radius:6px;padding:8px 16px;background:none;color:#c0392b;cursor:pointer;margin-left:auto'>Elimina</button>";
  }
  h += "<button id='tr-annulla' style='font:inherit;border:1px solid var(--line);border-radius:6px;padding:8px 16px;background:none;color:var(--tx2);cursor:pointer'>"
    + (id ? "Chiudi" : "Annulla") + "</button>";
  h += "</div>";

  return h;
}

/* "Ultima modifica: Mario Rossi, 30/09/2026 14:12" + storico a richiesta.
 * `modificato_da` puo' essere vuoto sulle schede create prima del D-074: in quel caso si
 * dice "non registrato" e non si finge di sapere. Una data senza un nome accanto, o un nome
 * inventato dal campo `chi` della creazione, sarebbero peggio del buco dichiarato. */
function firmaScheda(sc) {
  var chi = sc.modificato_da || null;
  var quando = sc.modificato || null;
  var creata = "Creata da <b>" + esc(sc.chi || "non registrato") + "</b>"
    + (sc.creato ? " il " + esc(dtIT(String(sc.creato))) : "");
  var ultima = chi
    ? "Ultima modifica di <b>" + esc(chi) + "</b>" + (quando ? " il " + esc(dtIT(String(quando))) : "")
    : "Ultima modifica: <span style='color:var(--tx2)'>non registrata</span> "
      + "<span style='font-size:12.5px;color:var(--tx2)'>(scheda anteriore al registro modifiche)</span>";
  return "<div class='card' style='margin-bottom:12px;padding:10px 14px;font-size:14px;"
    + "display:flex;flex-wrap:wrap;gap:6px 18px;align-items:center'>"
    + "<span>" + ultima + "</span>"
    + "<span style='color:var(--tx2)'>" + creata + "</span>"
    + "<button id='tr-storico' data-id='" + sc.id + "' style='font:inherit;font-size:13.5px;"
    + "border:1px solid var(--line);border-radius:6px;padding:3px 10px;background:none;"
    + "color:var(--tx2);cursor:pointer;margin-left:auto'>Cosa è cambiato</button>"
    + "<div id='tr-storico-box' style='display:none;width:100%;margin-top:8px;"
    + "border-top:1px solid var(--line);padding-top:8px'></div></div>";
}

/* Nome leggibile dei campi: nell'audit stanno col nome della colonna, e "data_prep" a
 * schermo e' gergo nostro, non italiano. */
var CAMPI_IT = {
  nome: "Nome", data_prep: "Data preparazione", lotto_interno: "Lotto interno",
  note: "Note", allergeni: "Allergeni", conservazione: "Conservazione", abbattimento: "Abbattimento",
  ingredienti: "Numero di ingredienti", password: "Password", livello: "Livello",
  attivo: "Attivo", username: "Utente", prezzo: "Prezzo", unita: "Unità", nota: "Promemoria",
};

/* Un valore dell'audit reso leggibile: null = "(vuoto)", array = elenco, booleano = sì/no. */
function valAudit(v) {
  if (v === null || v === undefined || v === "") return "<i style='color:var(--tx2)'>(vuoto)</i>";
  if (Array.isArray(v)) return v.length ? esc(v.join(", ")) : "<i style='color:var(--tx2)'>(nessuno)</i>";
  if (v === true) return "sì";
  if (v === false) return "no";
  return esc(String(v));
}

/* Le righe di /api/audit come elenco "campo: da -> a". */
function righeAudit(righe) {
  if (!righe || !righe.length)
    return "<div style='font-size:13.5px;color:var(--tx2)'>Nessuna modifica registrata.</div>";
  var AZ = { crea: "creata", modifica: "modificata", cancella: "cancellata" };
  return righe.map(function(r) {
    var campi = r.campi && typeof r.campi === "object" ? Object.keys(r.campi) : [];
    var det = campi.length
      ? "<ul style='margin:4px 0 0;padding-left:18px'>" + campi.map(function(k) {
          var c = r.campi[k];
          return "<li>" + esc(CAMPI_IT[k] || k) + ": " + valAudit(c.da)
            + " <span style='color:var(--tx2)'>→</span> <b>" + valAudit(c.a) + "</b></li>";
        }).join("") + "</ul>"
      : "";
    return "<div style='padding:6px 0;border-bottom:1px solid var(--line);font-size:14px'>"
      + "<b>" + esc(r.chi) + "</b>"
      + (r.fonte === "env" ? " <span style='font-size:12.5px;color:var(--tx2)'>(assistenza)</span>" : "")
      + " ha " + esc(AZ[r.azione] || r.azione) + " questa scheda"
      + " <span style='color:var(--tx2)'>il " + esc(dtIT(String(r.quando))) + "</span>"
      + det + "</div>";
  }).join("");
}

function renderIngredienti(lista) {
  if (!lista || !lista.length) {
    return "<p id='tr-ing-vuoto' style='color:var(--tx2);font-size:14.5px'>Nessun ingrediente ancora. Usa il campo di ricerca sopra o aggiungi una riga manuale.</p>";
  }
  var h = "<div class='tw'><table class='rsp' id='tr-ing-tab'><thead><tr>"
    + "<th data-lab='#'>#</th>"
    + "<th data-lab='Materia prima'>Materia prima</th>"
    + "<th data-lab='Lotto fornitore'>Lotto fornitore</th>"
    + "<th data-lab='Quantità'>Quantità</th>"
    + "<th data-lab='Unità'>Unità</th>"
    + "<th data-lab=''></th>"
    + "</tr></thead><tbody>";
  lista.forEach(function(ing, i) {
    var ePrep = ing.tipo === "preparato";
    var badgePrep = ePrep
      ? " <span style='display:inline-block;font-size:11px;font-weight:700;color:var(--acc2);border:1.5px solid var(--acc2);border-radius:4px;padding:0 4px;vertical-align:middle'>PREP.</span>"
      : "";
    /* Bordo sinistro viola per le righe preparato, come nel suggeritore */
    var stileRiga = ePrep ? " style='border-left:3px solid var(--acc2)'" : "";
    h += "<tr data-idx='" + i + "'" + stileRiga + ">"
      + "<td data-lab='#'>" + (i + 1) + "</td>"
      + "<td data-lab='Materia prima'>"
      + "<input type='hidden' class='tr-ing-tipo' data-idx='" + i + "' value='" + esc(ing.tipo || "") + "'>"
      + "<input type='text' class='tr-ing-desc' data-idx='" + i + "' value='" + esc(ing.descrizione || "") + "' "
      + "style='width:100%;box-sizing:border-box;font:inherit;border:1px solid var(--line);border-radius:4px;padding:3px 6px;background:var(--panel);color:var(--tx);min-width:120px'>"
      + badgePrep + "</td>"
      + "<td data-lab='Lotto fornitore'><input type='text' class='tr-ing-lotto' data-idx='" + i + "' value='" + esc(ing.lotto_fornitore || "") + "' placeholder='—' "
      + "style='font:inherit;border:1px solid " + (ePrep ? "var(--acc2)" : "var(--line)") + ";border-radius:4px;padding:3px 6px;background:var(--panel);color:" + (ePrep ? "var(--acc2)" : "var(--tx)") + ";width:130px;font-family:monospace;font-size:13.5px'></td>"
      + "<td data-lab='Quantità'><input type='number' class='tr-ing-qty' data-idx='" + i + "' value='" + esc(ing.qty != null ? ing.qty : "") + "' min='0' step='any' "
      + "style='font:inherit;border:1px solid var(--line);border-radius:4px;padding:3px 6px;background:var(--panel);color:var(--tx);width:90px'></td>"
      + "<td data-lab='Unità'><input type='text' class='tr-ing-unita' data-idx='" + i + "' value='" + esc(ing.unita || "") + "' placeholder='g/kg/pz' "
      + "style='font:inherit;border:1px solid var(--line);border-radius:4px;padding:3px 6px;background:var(--panel);color:var(--tx);width:60px'></td>"
      + "<td><button class='tr-ing-rm' data-idx='" + i + "' style='font:inherit;border:none;background:none;color:#c0392b;cursor:pointer;padding:2px 8px;font-size:17px'>✕</button></td>"
      + "</tr>";
  });
  h += "</tbody></table></div>";
  return h;
}

/* Raccoglie gli ingredienti correnti dal DOM */
function leggiIngredienti() {
  var lista = [];
  var s = V._trStato;
  var ingBase = (s.datiForm && s.datiForm.ingredienti) ? s.datiForm.ingredienti.slice() : [];
  var rows = document.querySelectorAll("#s-tracciabilita [data-idx]");
  /* Raccoglie per indice massimo */
  var maxIdx = -1;
  rows.forEach(function(el) { maxIdx = Math.max(maxIdx, Number(el.dataset.idx || 0)); });
  for (var i = 0; i <= maxIdx; i++) {
    var desc  = document.querySelector(".tr-ing-desc[data-idx='" + i + "']");
    var lotto = document.querySelector(".tr-ing-lotto[data-idx='" + i + "']");
    var qty   = document.querySelector(".tr-ing-qty[data-idx='" + i + "']");
    var unita = document.querySelector(".tr-ing-unita[data-idx='" + i + "']");
    var tipo  = document.querySelector(".tr-ing-tipo[data-idx='" + i + "']");
    if (!desc) continue;
    var d = desc.value.trim();
    if (!d) continue;
    var base = ingBase[i] || {};
    lista.push({
      descrizione: d,
      tipo: (tipo && tipo.value) || base.tipo || null,
      lotto_fornitore: lotto ? lotto.value.trim() || null : null,
      qty: qty && qty.value ? Number(qty.value) : null,
      unita: unita ? unita.value.trim() || null : null,
      id_sdi: base.id_sdi || null,
      n_riga: base.n_riga || null
    });
  }
  return lista;
}

/* Aggancia gli handler del form.
   apriForm arriva dalla closure della lista: da qui non sarebbe visibile. */
function agganciForm(apriForm) {
  var sec = document.getElementById("s-tracciabilita");
  if (!sec) return;
  var s = V._trStato;
  if (!s.vistaForm) return;

  /* Toggle visivo allergeni: click sul label inverte selezione e aggiorna stile.
     Se l'allergene proviene da un preparato già aggiunto, la deselezione chiede conferma:
     rimuoverlo significherebbe dichiarare un'assenza che la tracciabilità smentisce. */
  /* Applica lo stile visivo al label in base allo stato corrente del checkbox */
  function aggiornaStileAllerg(lbl, checked) {
    if (checked) {
      lbl.style.cssText = lbl.style.cssText
        .replace(/border:[^;]+;/, "border:2px solid var(--acc);")
        .replace(/background:[^;]+;/, "background:rgba(88,166,255,.13);")
        .replace(/color:[^;]+;/, "color:var(--tx);");
      lbl.style.border      = "2px solid var(--acc)";
      lbl.style.background  = "rgba(88,166,255,.13)";
      lbl.style.color       = "var(--tx)";
      lbl.dataset.allergSel = "1";
    } else {
      lbl.style.border      = "2px solid var(--line)";
      lbl.style.background  = "var(--panel)";
      lbl.style.color       = "var(--tx2)";
      lbl.dataset.allergSel = "0";
    }
  }

  /* Toggle conservazione: la casella dell'abbattimento segue la modalità. Tornando al +2 si
     riparte da "no": la spunta obbligata del -18 non deve restare come scelta fatta. */
  var cbAbb = document.getElementById("tr-abb");
  var notaAbbEl = document.getElementById("tr-abb-nota");
  function impostaCons(val) {
    document.querySelectorAll("label[data-cons]").forEach(function(l) {
      var on = l.dataset.cons === val;
      l.style.cssText = stileCons(on);
      var r = l.querySelector("input"); if (r) r.checked = on;
    });
    if (cbAbb) {
      if (val === "-18") cbAbb.checked = true;
      else if (val === "amb" || cbAbb.disabled) cbAbb.checked = false;
      cbAbb.disabled = val !== "+2";
    }
    if (notaAbbEl) notaAbbEl.textContent = notaAbb(val);
  }
  document.querySelectorAll("label[data-cons]").forEach(function(l) {
    l.onclick = function(e) { e.preventDefault(); impostaCons(l.dataset.cons); };
  });

  sec.querySelectorAll(".tr-allerg").forEach(function(cb) {
    var lbl = cb.parentElement;
    lbl.onclick = function() {
      var statoCorrente = cb.checked;
      if (!statoCorrente) {
        /* Sta selezionando: toggle normale, nessun avviso */
        cb.checked = true;
        aggiornaStileAllerg(lbl, true);
        return;
      }
      /* Sta deselezionando — legge _adp al momento del click */
      var _adp = s.datiForm && s.datiForm._allergeniDaPreparati;
      var nomeLab = (lbl.textContent || lbl.innerText || cb.value).trim();

      /* Caso 1: allergene portato da un preparato usato come ingrediente */
      if (_adp && _adp[cb.value]) {
        cb.checked = true;
        aggiornaStileAllerg(lbl, true);
        mostraWarn(
          "<b>" + esc(nomeLab) + "</b> è presente in: <b>" + esc(_adp[cb.value].join(", ")) + "</b>. Rimuoverlo renderebbe la scheda difforme dalla realtà.",
          function() { cb.checked = false; aggiornaStileAllerg(lbl, false); }
        );
        return;
      }

      /* Caso 2: scheda esistente in modifica — allergene già salvato nel DB */
      if (s.idForm) {
        cb.checked = true;
        aggiornaStileAllerg(lbl, true);
        mostraWarn(
          "<b>" + esc(nomeLab) + "</b> era già dichiarato in questa scheda. Rimuoverlo aggiorna la dichiarazione allergeni.",
          function() { cb.checked = false; aggiornaStileAllerg(lbl, false); }
        );
        return;
      }

      /* Caso 3: nuova scheda, toggle libero */
      cb.checked = false;
      aggiornaStileAllerg(lbl, false);
    };
  });

  /* Auto-genera lotto quando cambia nome o data.
     Il calcolo viene fatto lato server (/api/lotto-check) così vengono rilevate
     collisioni con schede fuori dal range correntemente caricato in memoria. */
  var nomeEl  = document.getElementById("tr-nome");
  var dataEl  = document.getElementById("tr-data");
  var lottoEl = document.getElementById("tr-lotto");
  var _lottoDebounce = null;
  /* Scheda nuova con il lotto già compilato = Rifai/Replica: quel lotto l'ha calcolato il
     codice per la data di oggi, non lo chef. Va marcato come auto-generato, altrimenti
     cambiando data o nome resterebbe il lotto di oggi su una preparazione di un altro giorno. */
  if (lottoEl && !s.idForm && lottoEl.value) lottoEl.dataset.autoGen = lottoEl.value;

  function aggiornalotto() {
    if (!lottoEl || !nomeEl || !dataEl) return;
    var nome = nomeEl.value.trim();
    var data = dataEl.value;
    if (!nome || !data) return;
    /* Sovrascrive solo se il campo è ancora quello auto-generato (non modificato a mano) */
    clearTimeout(_lottoDebounce);
    _lottoDebounce = setTimeout(function() {
      apiFetch("/api/lotto-check?nome=" + encodeURIComponent(nome) + "&data=" + encodeURIComponent(data))
        .then(function(d) {
          if (d.lotto && (!lottoEl.value || lottoEl.dataset.autoGen === lottoEl.value)) {
            lottoEl.value = d.lotto;
            lottoEl.dataset.autoGen = d.lotto;
          }
        })
        .catch(function() {
          /* fallback locale in caso di errore di rete */
          var gen = calcolaProssimoLotto(nome, data);
          if (gen && (!lottoEl.value || lottoEl.dataset.autoGen === lottoEl.value)) {
            lottoEl.value = gen;
            lottoEl.dataset.autoGen = gen;
          }
        });
    }, 400);
  }
  if (nomeEl)  nomeEl.oninput  = aggiornalotto;
  if (dataEl)  dataEl.onchange = aggiornalotto;

  /* Suggeritore materie prime */
  var ingQ    = document.getElementById("tr-ing-q");
  var ingForn = document.getElementById("tr-ing-forn");
  var ingDal  = document.getElementById("tr-ing-dal");
  var ingAl   = document.getElementById("tr-ing-al");
  var sugEl   = document.getElementById("tr-sug");
  var _debounce = null;

  if (ingQ && sugEl) {
    function eseguiRicerca() {
      var q    = ingQ.value.trim();
      var forn = ingForn ? ingForn.value.trim() : "";
      var dal  = ingDal  ? ingDal.value.trim()  : "";
      var al   = ingAl   ? ingAl.value.trim()   : "";
      if (!q && !forn && !dal && !al) { sugEl.style.display = "none"; return; }
      var url = "/api/materie_prime?limite=40";
      if (q)    url += "&q="         + encodeURIComponent(q);
      if (forn) url += "&fornitore=" + encodeURIComponent(forn);
      if (dal)  url += "&dal="       + encodeURIComponent(dal);
      if (al)   url += "&al="        + encodeURIComponent(al);
      apiFetch(url)
        .then(function(d) {
          var righe = d.righe || [];
          if (!righe.length) {
            sugEl.innerHTML = "<div style='padding:10px 14px;color:var(--tx2);font-size:14.5px'>Nessun acquisto trovato per \"" + esc(q) + "\"</div>";
            sugEl.style.display = "block";
            return;
          }
          /* Unita' dell'ingrediente = unita' di riferimento del prodotto (D-064: eccezioni
             del cliente, poi FOOD KG / BEVERAGE LT), non piu' l'UM scritta in fattura, che
             per un ingrediente puo' essere CT o NR. Senza regola resta l'UM della fattura.
             La stessa unita' si mostra nel suggerimento: si vede cio' che verra' inserito. */
          righe.forEach(function(r) {
            var WM = window.MEDUZA;
            var rif = r.tipo !== "preparato" && WM && WM.unitaRif
              ? WM.unitaRif(r.descrizione, r.fornitore, WM.macroDiCat(r.categoria)) : null;
            r.unitaIng = rif || r.unita || null;
          });
          sugEl.innerHTML = righe.map(function(r, i) {
            var ePrep = r.tipo === "preparato";
            /* Preparati: bordo sinistro spesso viola (acc2), sfondo leggermente diverso */
            var stileRiga = "padding:8px 14px;cursor:pointer;border-bottom:1px solid var(--line);font-size:14.5px;display:flex;justify-content:space-between;align-items:center;gap:12px;"
              + (ePrep ? "border-left:3px solid var(--acc2);padding-left:11px;" : "");
            var badgePrep = ePrep
              ? "<span style='display:inline-block;font-size:11px;font-weight:700;color:var(--acc2);border:1.5px solid var(--acc2);border-radius:4px;padding:0 5px;margin-left:6px;vertical-align:middle;letter-spacing:.03em'>PREP.</span>"
              : "";
            return "<div data-tr-sug='" + i + "' style='" + stileRiga + "'>"
              + "<div><b>" + esc(r.descrizione) + "</b>" + badgePrep
              + (r.unitaIng ? " <span style='font-size:12.5px;color:var(--tx2)'>(" + esc(r.unitaIng) + ")</span>" : "")
              + (r.lotto_fornitore ? "<br><span style='font-size:12.5px;color:" + (ePrep ? "var(--acc2)" : "var(--acc)") + "'>Lotto: " + esc(r.lotto_fornitore) + "</span>" : "") + "</div>"
              + "<div style='color:var(--tx2);font-size:12.5px;text-align:right'>"
              + esc(ePrep ? "Preparato interno" : (r.fornitore || ""))
              + "<br>" + fData(r.data_fattura) + "</div>"
              + "</div>";
          }).join("");
          sugEl.style.display = "block";
          /* Memorizza i risultati per quando si clicca */
          sugEl._righe = righe;
          sugEl.querySelectorAll("[data-tr-sug]").forEach(function(el) {
            el.onmousedown = function(e) {
              e.preventDefault();
              var r = sugEl._righe[Number(el.dataset.trSug)];
              /* Aggiunge come nuovo ingrediente */
              var s = V._trStato;
              if (!s.datiForm) s.datiForm = { ingredienti: [] };
              if (!s.datiForm.ingredienti) s.datiForm.ingredienti = [];
              s.datiForm.ingredienti.push({
                descrizione: r.descrizione,
                tipo: r.tipo || null,
                lotto_fornitore: r.lotto_fornitore || null,
                qty: null,
                unita: r.unitaIng || null,
                id_sdi: r.id_sdi || null,
                n_riga: r.n_riga || null
              });
              /* Se è un preparato, mergia i suoi allergeni nel form padre */
              if (r.tipo === "preparato" && Array.isArray(r.allergeni) && r.allergeni.length) {
                /* Aggiorna checkbox + stile label per ogni allergene del preparato */
                r.allergeni.forEach(function(k) {
                  var cb = document.querySelector(".tr-allerg[value='" + k + "']");
                  if (cb && !cb.checked) {
                    cb.checked = true;
                    if (cb.parentElement) aggiornaStileAllerg(cb.parentElement, true);
                  }
                });
                /* Aggiorna anche datiForm.allergeni in memoria */
                if (!s.datiForm.allergeni) s.datiForm.allergeni = [];
                r.allergeni.forEach(function(k) {
                  if (s.datiForm.allergeni.indexOf(k) === -1) s.datiForm.allergeni.push(k);
                });
                /* Registra quale preparato ha portato ogni allergene (per il warning di deselezione) */
                if (!s.datiForm._allergeniDaPreparati) s.datiForm._allergeniDaPreparati = {};
                r.allergeni.forEach(function(k) {
                  if (!s.datiForm._allergeniDaPreparati[k]) s.datiForm._allergeniDaPreparati[k] = [];
                  if (s.datiForm._allergeniDaPreparati[k].indexOf(r.descrizione) === -1)
                    s.datiForm._allergeniDaPreparati[k].push(r.descrizione);
                });
              }
              ingQ.value = "";
              sugEl.style.display = "none";
              var listaEl = document.getElementById("tr-ing-lista");
              if (listaEl) listaEl.innerHTML = renderIngredienti(s.datiForm.ingredienti);
              agganciIngHandler();
            };
            el.onmouseenter = function() { el.style.background = "var(--panel2)"; };
            el.onmouseleave = function() { el.style.background = ""; };
          });
        })
        .catch(function(err) {
          console.error("autocomplete materie_prime:", err);
          sugEl.innerHTML = "<div style='padding:10px 14px;color:#c0392b;font-size:14.5px'>Errore caricamento materie prime</div>";
          sugEl.style.display = "block";
        });
    }

    ingQ.oninput = function() {
      clearTimeout(_debounce);
      _debounce = setTimeout(eseguiRicerca, 200);
    };
    ingQ.onfocus = function() {
      if (ingQ.value.trim() || (ingForn && ingForn.value.trim())) eseguiRicerca();
    };
    ingQ.onblur = function() { setTimeout(function() { sugEl.style.display = "none"; }, 150); };
    if (ingForn) {
      ingForn.oninput = function() {
        clearTimeout(_debounce);
        _debounce = setTimeout(eseguiRicerca, 200);
      };
      ingForn.onblur = function() { setTimeout(function() { sugEl.style.display = "none"; }, 150); };
    }
    if (ingDal) {
      ingDal.onchange = function() { clearTimeout(_debounce); _debounce = setTimeout(eseguiRicerca, 100); };
    }
    if (ingAl) {
      ingAl.onchange = function() { clearTimeout(_debounce); _debounce = setTimeout(eseguiRicerca, 100); };
    }
  }

  /* Aggiungi riga manuale */
  var addBtn = document.getElementById("tr-ing-add");
  if (addBtn) {
    addBtn.onclick = function() {
      var s = V._trStato;
      if (!s.datiForm) s.datiForm = { ingredienti: [] };
      if (!s.datiForm.ingredienti) s.datiForm.ingredienti = [];
      s.datiForm.ingredienti.push({ descrizione: "", lotto_fornitore: null, qty: null, unita: null });
      var listaEl = document.getElementById("tr-ing-lista");
      if (listaEl) listaEl.innerHTML = renderIngredienti(s.datiForm.ingredienti);
      agganciIngHandler();
    };
  }

  agganciIngHandler();

  /* Salva */
  var salvaBtn = document.getElementById("tr-salva");
  if (salvaBtn) {
    salvaBtn.onclick = function() {
      var nome     = (document.getElementById("tr-nome")  || {}).value || "";
      var dataPrep = (document.getElementById("tr-data")  || {}).value || "";
      var lotto    = (document.getElementById("tr-lotto") || {}).value || "";
      var note     = (document.getElementById("tr-note")  || {}).value || "";
      nome = nome.trim(); dataPrep = dataPrep.trim(); lotto = lotto.trim();
      if (!nome) { alert("Inserisci il nome del preparato."); return; }
      if (!dataPrep) { alert("Inserisci la data di preparazione."); return; }
      var ingredienti = leggiIngredienti();
      var allergeni = [];
      sec.querySelectorAll(".tr-allerg:checked").forEach(function(cb) {
        allergeni.push(cb.value);
      });
      var radCons = sec.querySelector("input[name='tr-cons']:checked");
      var conservazione = radCons ? radCons.value : "+2";
      var cbAbbS = document.getElementById("tr-abb");
      var abbattimento = conservazione === "-18" || (conservazione === "+2" && !!(cbAbbS && cbAbbS.checked));
      salvaBtn.disabled = true;
      salvaBtn.textContent = "Salvo…";
      var idCorr = s.idForm;
      var body = { nome: nome, data_prep: dataPrep, note: note || null,
                   ingredienti: ingredienti, allergeni: allergeni, conservazione: conservazione,
                   abbattimento: abbattimento };
      if (lotto) body.lotto_interno = lotto;
      /* Versione letta all'apertura (D-067): se un altro dispositivo ha salvato nel
         frattempo il server risponde 409 invece di sovrascrivere il suo lavoro. */
      if (idCorr && s.datiForm && s.datiForm.versione) body.versione = s.datiForm.versione;
      var url = idCorr ? "/api/preparazione?id=" + idCorr : "/api/preparazioni";
      var metodo = idCorr ? "PUT" : "POST";
      apiFetch(url, {
        method: metodo,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }).then(function(d) {
        /* Torna alla lista e ricarica */
        s.vistaForm = false; s.idForm = null; s.datiForm = null; s.erroreForm = null;
        s.schede = null; s.caricando = false;
        var sec = document.getElementById("s-tracciabilita");
        if (sec) {
          var v = V.tracciabilita();
          sec.innerHTML = v.html;
          if (v.after) v.after();
        }
        /* Stampa automatica se nuova scheda */
        if (!idCorr && d.id) {
          stampaScheda(d.id);
        }
      }).catch(function(e) {
        salvaBtn.disabled = false;
        salvaBtn.textContent = idCorr ? "Salva modifiche" : "Crea scheda";
        /* Il messaggio dice sempre se qualcosa e' stato scritto: il server risponde
           "nessuna modifica è stata scritta" su ogni errore, perche' la transazione
           e' tutta o niente. Il form resta aperto con i dati inseriti. */
        alert("Non salvato. " + e.message);
      });
    };
  }

  /* Annulla */
  var annullaBtn = document.getElementById("tr-annulla");
  if (annullaBtn) {
    annullaBtn.onclick = function() {
      s.vistaForm = false; s.idForm = null; s.datiForm = null; s.erroreForm = null;
      var sec = document.getElementById("s-tracciabilita");
      if (sec) {
        var v = V.tracciabilita();
        sec.innerHTML = v.html;
        if (v.after) v.after();
      }
    };
  }

  /* Elimina */
  var elimBtn = document.getElementById("tr-elimina");
  if (elimBtn) {
    elimBtn.onclick = function() {
      if (!confirm("Elimina questa scheda? L'operazione non è reversibile.")) return;
      var idCorr = s.idForm;
      apiFetch("/api/preparazione?id=" + idCorr, { method: "DELETE" })
        .then(function() {
          /* Rimuove dalla lista in memoria, chiude il form e ridisegna senza fetch */
          if (s.schede) {
            s.schede = s.schede.filter(function(sc) { return sc.id !== idCorr; });
          }
          s.vistaForm = false; s.idForm = null; s.datiForm = null; s.erroreForm = null;
          var sec = document.getElementById("s-tracciabilita");
          if (sec) { var v = V.tracciabilita(); sec.innerHTML = v.html; if (v.after) v.after(); }
        })
        .catch(function(e) { alert("Errore: " + e.message); });
    };
  }

  /* Replica dal form */
  var replicaBtnForm = document.getElementById("tr-replica-form");
  if (replicaBtnForm) {
    replicaBtnForm.onclick = function() {
      if (s.idForm) {
        var idDaReplicare = s.idForm;
        apriForm(null, idDaReplicare);
      }
    };
  }

  /* "Cosa è cambiato": lo storico si chiede al server SOLO al clic (D-074). Caricarlo col
     form vorrebbe dire una richiesta in piu' su ogni apertura di scheda per un pannello che
     quasi nessuno apre. Se il livello non puo' leggerlo (403) lo dice, non finge di non
     avere modifiche. */
  var storicoBtn = document.getElementById("tr-storico");
  if (storicoBtn) {
    storicoBtn.onclick = function() {
      var box = document.getElementById("tr-storico-box");
      if (!box) return;
      if (box.style.display !== "none") { box.style.display = "none"; return; }
      box.style.display = "block";
      box.innerHTML = "<div style='font-size:13.5px;color:var(--tx2)'>Carico…</div>";
      apiFetch("/api/audit?entita=preparazione&chiave=" + encodeURIComponent(storicoBtn.dataset.id))
        .then(function(d) { box.innerHTML = righeAudit(d.righe); })
        .catch(function(e) {
          box.innerHTML = "<div style='font-size:13.5px;color:var(--tx2)'>Storico non disponibile: "
            + esc(e.message) + "</div>";
        });
    };
  }

  /* Stampa dal form */
  var stampaBtnForm = document.getElementById("tr-stampa-form");
  if (stampaBtnForm) {
    stampaBtnForm.onclick = function() { if (s.idForm) stampaScheda(s.idForm); };
  }
  var etichettaBtnForm = document.getElementById("tr-etichetta-form");
  if (etichettaBtnForm) {
    etichettaBtnForm.onclick = function() { if (s.idForm) stampaEtichetta(s.idForm); };
  }
}

/* Handler rimozione riga ingrediente */
function agganciIngHandler() {
  document.querySelectorAll(".tr-ing-rm").forEach(function(b) {
    b.onclick = function() {
      var idx = Number(b.dataset.idx);
      var s = V._trStato;
      if (!s.datiForm) return;

      /* Se è un preparato con allergeni, avvisa prima di rimuoverlo */
      var tipoEl = document.querySelector(".tr-ing-tipo[data-idx='" + idx + "']");
      var ePrep  = tipoEl && tipoEl.value === "preparato";
      var _adp   = s.datiForm._allergeniDaPreparati;
      var descEl = document.querySelector(".tr-ing-desc[data-idx='" + idx + "']");
      var nomeIng = descEl ? descEl.value.trim() : "";
      /* Trova gli allergeni portati da questo preparato specifico */
      var allergeniDiQuestoPrep = ePrep && _adp
        ? Object.keys(_adp).filter(function(k) { return _adp[k].indexOf(nomeIng) >= 0; })
        : [];

      function eseguiRimozione() {
        var ing = leggiIngredienti();
        ing.splice(idx, 1);
        s.datiForm.ingredienti = ing;
        /* Aggiorna _allergeniDaPreparati rimuovendo i riferimenti a questo preparato */
        if (ePrep && _adp && nomeIng) {
          Object.keys(_adp).forEach(function(k) {
            var pos = _adp[k].indexOf(nomeIng);
            if (pos >= 0) _adp[k].splice(pos, 1);
            if (_adp[k].length === 0) delete _adp[k];
          });
        }
        var listaEl = document.getElementById("tr-ing-lista");
        if (listaEl) listaEl.innerHTML = renderIngredienti(s.datiForm.ingredienti);
        agganciIngHandler();
      }

      if (allergeniDiQuestoPrep.length) {
        mostraWarn(
          "Rimuovendo <b>" + esc(nomeIng) + "</b> si perdono gli allergeni: <b>"
          + esc(allergeniDiQuestoPrep.join(", ")) + "</b>. Potrebbero essere ancora presenti nella ricetta.",
          eseguiRimozione
        );
      } else {
        eseguiRimozione();
      }
    };
  });
}

/* ============================================================ STAMPA SCHEDA */
function stampaScheda(id) {
  apiFetch("/api/preparazione?id=" + id)
    .then(function(d) {
      var sc = d.scheda;
      var win = window.open("", "_blank", "width=800,height=700");
      if (!win) { alert("Abilita i popup per stampare la scheda."); return; }
      var ingredientiRighe = (sc.ingredienti || []).map(function(ing) {
        return "<tr>"
          + "<td style='border:1px solid #333;padding:6px 8px'>" + esc(ing.descrizione || "") + "</td>"
          + "<td style='border:1px solid #333;padding:6px 8px;text-align:center;font-family:monospace'>"
          + (ing.lotto_fornitore ? esc(ing.lotto_fornitore) : "") + "</td>"
          + "<td style='border:1px solid #333;padding:6px 8px;text-align:right'>"
          + (ing.qty != null ? String(ing.qty).replace(".", ",") + " " + esc(ing.unita || "") : "") + "</td>"
          + "<td style='border:1px solid #333;padding:6px 8px'>&nbsp;</td>"
          + "</tr>";
      });
      /* Nessuna riga vuota: solo ingredienti reali */
      win.document.write("<!DOCTYPE html><html lang='it'><head><meta charset='utf-8'>"
        + "<title>Scheda tracciabilità — " + esc(sc.nome) + "</title>"
        + "<style>"
        + "body{font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#000;margin:0;padding:20px}"
        + "table{width:100%;border-collapse:collapse}"
        + ".intestazione{text-align:center;margin-bottom:16px;line-height:1.5}"
        + ".intestazione h2{font-size:14px;margin:0}"
        + ".intestazione .indirizzo{font-style:italic;font-size:11px}"
        + ".box-info{border:1px solid #333;padding:8px 12px;margin-bottom:14px}"
        + ".box-info td{padding:3px 8px 3px 0;font-size:12px;width:50%}"
        + "h3{font-size:12px;text-align:center;border:1px solid #333;border-bottom:0;padding:5px;margin:0;background:#f5f5f5}"
        + "th{border:1px solid #333;padding:6px 8px;background:#f5f5f5;text-align:left;font-size:11px}"
        + ".firma{margin-top:40px;display:flex;justify-content:space-between;font-size:11px}"
        + ".firma-box{position:relative;width:42%;border-bottom:1px solid #333;padding-bottom:4px;text-align:center}"
        + ".firma-label{font-size:11px;color:#333;margin-top:4px;text-align:center}"
        + ".firma-img{position:absolute;bottom:-8px;left:50%;transform:translateX(-50%);height:55px;pointer-events:none;z-index:2}"
        + ".data-val{position:absolute;bottom:4px;left:50%;transform:translateX(-50%);font-size:13px;font-family:Arial,sans-serif;white-space:nowrap}"
        + "@media print{body{margin:0;padding:10px}}"
        + "</style></head><body>"
        + "<div class='intestazione'>"
        + "<div style='border:1px solid #333;padding:8px;display:inline-block;width:100%;box-sizing:border-box'>"
        + "<div style='display:flex;justify-content:space-between;font-size:11px;margin-bottom:4px'>"
        + "<span>Manuale Aziendale di Autocontrollo</span>"
        + "<span style='text-align:right'>Ed: 01 - Rev: 00<br>Data: " + esc(sc.data_prep ? fData(sc.data_prep) : "") + "<br>Mod 9.01</span>"
        + "</div>"
        + "<h2>SERTOURIST SRL - TUKA BEACH</h2>"
        + "<div class='indirizzo'>Via Vito Siciliani — 76011 Bisceglie (BT)</div>"
        + "<div style='font-size:13px;font-weight:bold;margin-top:8px;border-top:1px solid #333;padding-top:6px'>Cap. 9: TRACCIABILITÀ E RINTRACCIABILITÀ</div>"
        + "</div></div>"
        + "<h3 style='margin-top:14px'>Registro tracciabilità</h3>"
        + "<table class='box-info'><tbody>"
        + "<tr><td><b>Data di preparazione:</b></td><td>" + esc(fData(sc.data_prep)) + "</td></tr>"
        + "<tr><td><b>Prodotto:</b></td><td>" + esc(sc.nome) + "</td></tr>"
        + "<tr><td><b>Lotto interno:</b></td><td style='font-family:monospace'>" + esc(sc.lotto_interno) + "</td></tr>"
        + "<tr><td><b>Conservazione:</b></td><td>"
        + (consDi(sc).cons === "-18"
            ? "da conservare a -18°C e decongelare a temperature controllata"
            : consDi(sc).cons === "amb" ? "a temperatura ambiente" : "+2°C")
        + "</td></tr>"
        + "<tr><td><b>Abbattimento:</b></td><td>" + (consDi(sc).abb ? "sì" : "no") + "</td></tr>"
        + (sc.note ? "<tr><td><b>Note:</b></td><td>" + esc(sc.note) + "</td></tr>" : "")
        + "</tbody></table>"
        + "<table>"
        + "<thead><tr>"
        + "<th style='width:35%'>Materie Prime</th>"
        + "<th style='width:22%'>Lotto</th>"
        + "<th style='width:20%'>Quantità utilizzata</th>"
        + "<th style='width:23%'>Firma addetto operazione</th>"
        + "</tr></thead>"
        + "<tbody>" + ingredientiRighe.join("") + "</tbody>"
        + "</table>"
        + (sc.allergeni && sc.allergeni.length
          ? "<div style='margin-top:14px;border:1px solid #333;padding:8px 12px'>"
            + "<b style='font-size:11px'>ALLERGENI PRESENTI (Reg. UE 1169/2011):</b>"
            + "<div style='display:flex;flex-wrap:wrap;gap:4px;margin-top:6px'>"
            + sc.allergeni.map(function(k) { return allergPillPrint(k); }).join("")
            + "</div></div>"
          : "")
        + "<div class='firma'>"
        + "<div style='width:42%'>"
        + "<div class='firma-box' style='width:100%;min-height:35px'>"
        + "<img class='firma-img' src='/firma-simone.png' alt='Firma'>"
        + "</div>"
        + "<div class='firma-label'>Firma responsabile H.A.C.C.P.</div>"
        + "</div>"
        + "<div style='width:42%'>"
        + "<div class='firma-box' style='width:100%;min-height:35px'>"
        + "<div class='data-val'>" + esc(sc.data_prep ? fData(sc.data_prep) : "") + "</div>"
        + "</div>"
        + "<div class='firma-label'>Data firma</div>"
        + "</div>"
        + "</div>"
        + "</body></html>");
      win.document.close();
      win.focus();
      setTimeout(function() { win.print(); }, 400);
    })
    .catch(function(e) { alert("Errore caricamento scheda: " + e.message); });
}

/* ================================================= SCHEDA ABBATTIMENTO (06/10) */
/* «Scheda di controllo prodotti abbattuti e stoccati», come il modulo cartaceo del cliente:
 * una riga per ogni preparato del periodo che passa dall'abbattimento. Dalla scheda del
 * preparato vengono nome, lotto, data di abbattimento (= preparazione) e scadenze, con le
 * stesse regole proposte dall'etichetta (GIORNI_SCADENZA). La FASE 2 (surgelamento) è dei
 * soli -18; per gli altri la cella è barrata.
 * D-128 (13/10, Walter): accanto al nome SOLO il lotto del preparato, non le materie prime;
 * righe dalla scadenza più recente, a parità dall'abbattimento più recente; una spunta per
 * riga sceglie cosa va sulla carta (le righe senza spunta non si stampano e non bloccano).
 * NIENTE A PENNA (D-105, Walter: «mai nulla deve essere scritto a penna, al massimo modificabile
 * prima della stampa con un clic»). Ogni cella si scrive o si corregge con un clic (editaInLinea).
 * Quelle che il gestionale non conosce — pezzi o peso, ora di inizio, data e ora di fine
 * abbattimento — partono vuote e segnate, e finché ne resta una vuota il foglio non si stampa.
 * Nessun orario proposto: un registro HACCP con un'ora inventata è peggio di uno vuoto, e un
 * «inizio + 90 minuti» uguale su ogni riga lo riconosce chiunque lo controlli. Le righe in bianco
 * in fondo non ci sono più: «+ Aggiungi riga» ne aggiunge una, da scrivere allo stesso modo.
 * SI SALVA DA SOLO (D-106): ogni cella va su /api/abbattimento appena se ne esce, con ✓ o ✗
 * accanto; la ✗ si riprova con un clic, e chiudendo (Chiudi o la ✕ della finestra) si riprova
 * tutto cio' che non e' andato, dicendo cosa non si e' salvato. Il periodo si ricarica da solo
 * cambiando le date. */
var ABB_COL = [
  { k: "tipo", t: "text", lab: "Tipo di prodotto" }, { k: "ident", t: "righe", lab: "Identificazione" },
  /* D-130 (13/10, Walter): prima la data di abbattimento, alla sua destra la scadenza */
  { k: "pezzi", t: "text", lab: "N° pezzi o peso" }, { k: "abb", t: "date", lab: "Data abbattimento" },
  { k: "scad", t: "date", lab: "Scadenza" }, { k: "ini", t: "time", lab: "Ora inizio" },
  { k: "fine", t: "datetime-local", lab: "Data e ora fine" },
  { k: "surg", t: "date", f2: true, lab: "Data surgelamento" }, { k: "scad2", t: "date", f2: true, lab: "Scadenza surgelato" }
];
/* Un valore com'è salvato ("2026-10-09", "14:30", "2026-10-09T14:30", testo) com'è stampato */
function valStampa(t, v) {
  if (!v) return "";
  if (t === "date") return esc(fData(v));
  if (t === "datetime-local") return esc(fData(v.slice(0, 10))) + " ore " + esc(v.slice(11, 16));
  return esc(v).replace(/\n/g, "<br>");
}
/* Modifica sul posto: il clic su un valore lo trasforma nel campo giusto (data, ora, testo); Invio
 * o un clic fuori salva, Esc annulla. `fatto(valore)` riscrive la cella. Serve a scheda di
 * abbattimento ed etichetta, ognuna nella sua finestra: per questo riceve il documento. */
function editaInLinea(doc, el, tipo, val, fatto) {
  if (el.querySelector(".ed-inp")) return;
  var inp = doc.createElement(tipo === "righe" ? "textarea" : "input");
  if (tipo !== "righe") inp.type = tipo;
  inp.className = "ed-inp";
  inp.value = val || "";
  var prima = el.innerHTML, chiuso = false;
  el.innerHTML = "";
  el.appendChild(inp);
  function chiudi(salva) {
    if (chiuso) return;
    chiuso = true;
    if (!salva) { el.innerHTML = prima; return; }
    fatto(tipo === "righe" ? inp.value.split("\n").map(function(s) { return s.trim(); }).filter(Boolean).join("\n")
      : inp.value.trim());
  }
  inp.onkeydown = function(e) {
    if (e.key === "Escape") { e.preventDefault(); chiudi(false); }
    else if (e.key === "Enter" && !(tipo === "righe" && e.shiftKey)) { e.preventDefault(); chiudi(true); }
  };
  inp.onblur = function() { chiudi(true); };
  inp.onclick = function(e) { e.stopPropagation(); };
  inp.focus();
  /* il calendario si apre subito: e' quello che si voleva toccando la data */
  try { if (tipo !== "righe" && tipo !== "text" && inp.showPicker) inp.showPicker(); } catch (e) {}
}

/* Una richiesta a /api/abbattimento. Non apiFetch: un 401 qui non deve portare via la pagina
   (si perderebbe cio' che non e' salvato), e un errore deve dire una frase, non «Unexpected
   token». Gira nella finestra del gestionale, non in quella della scheda: una richiesta partita
   mentre la scheda si chiude arriva lo stesso (keepalive se la chiude anche il gestionale). */
function inviaAbb(metodo, url, corpo, keepalive) {
  return fetch(url, { method: metodo, credentials: "same-origin", keepalive: !!keepalive,
    headers: corpo ? { "Content-Type": "application/json" } : {}, body: corpo ? JSON.stringify(corpo) : undefined })
    .then(function(r) {
      return r.text().then(function(t) {
        var j = null;
        try { j = JSON.parse(t); } catch (e) {}
        if (r.ok && j) return j;
        throw new Error(r.status === 401 ? "sessione scaduta: rientra nel gestionale"
          : r.status === 403 ? "il tuo livello non può modificare la scheda"
          : j && j.errore ? j.errore : "il server ha risposto " + r.status);
      });
    }, function() { throw new Error("rete non raggiungibile"); });
}

function stampaAbbattimento(dal0, al0) {
  var win = window.open("", "_blank", "width=1200,height=760");
  if (!win) { alert("Abilita i popup per stampare la scheda di abbattimento."); return; }
  var oggi = isoD(new Date());
  var dal = dal0 || sommaGiorni(oggi, -6), al = al0 || oggi;
  var doc = win.document;
  doc.open();
  doc.write("<!DOCTYPE html><html lang='it'><head><meta charset='utf-8'>"
    + "<title>Scheda di controllo prodotti abbattuti e stoccati</title><style>"
    + "@page{size:A4 landscape;margin:8mm}"
    + "*{box-sizing:border-box}"
    + "body{margin:0;padding:14px;font-family:'Times New Roman',Times,serif;color:#000;background:#fff}"
    + ".barra{display:flex;flex-wrap:wrap;gap:10px 14px;align-items:flex-end;padding:10px 0 14px;font-family:Arial,sans-serif;font-size:13px}"
    + ".barra label{display:flex;flex-direction:column;gap:3px;font-size:11px;color:#555}"
    + ".barra input{font:inherit;font-size:14px;padding:4px 6px;border:1px solid #bbb;border-radius:4px}"
    + ".barra button{font:inherit;padding:7px 14px;border:1px solid #bbb;border-radius:5px;background:#fff;cursor:pointer}"
    + ".barra .primario{background:#111;border-color:#111;color:#fff;font-weight:600}"
    + ".barra .stato{font-size:12px;color:#666}"
    + ".barra .stato.ko{color:#b42318;font-weight:600}"
    + ".barra .nota{flex-basis:100%;font-size:11px;color:#666}"
    + "table{width:100%;border-collapse:collapse}"
    + ".testa td{border:1.5px solid #000;height:22mm}"
    + ".testa .tit{text-align:center;font-size:24pt;font-weight:bold;font-style:italic}"
    + ".testa .lat{width:15%;text-align:center;font-family:Arial,sans-serif;font-size:9pt}"
    + ".testa .pic{width:8%;text-align:center;font-family:Arial,sans-serif;font-size:8.5pt}"
    + ".periodo{margin:8px 0 6px;font-family:Arial,sans-serif;font-size:10pt}"
    + ".reg th,.reg td{border:1px solid #000;padding:4px 5px;vertical-align:middle}"
    + ".reg th{background:#d9e1f2;font-weight:normal;font-size:8.5pt;text-transform:uppercase;text-align:center;line-height:1.2}"
    + ".reg th.fase{background:#4472c4;color:#fff;font-weight:bold;font-size:12pt;padding:2px}"
    + ".reg td{font-size:10pt;height:13mm;text-align:center}"
    + ".reg td.prod{text-align:left;font-weight:bold}"
    + ".reg td.id{text-align:left;font-size:8.5pt;line-height:1.25}"
    + ".reg td.na{background:#f0f0f0;color:#888}"
    /* solo a schermo: cosa si tocca, cosa manca, il campo che si sta scrivendo, il salvataggio */
    + ".reg td.ed{cursor:pointer}"
    + ".reg td.ed:hover{outline:2px solid #4472c4;outline-offset:-2px}"
    + ".reg td.manca{background:#fdecec}"
    + ".reg td.manca::after{content:'clic per scrivere';color:#b42318;font:italic 8pt Arial,sans-serif}"
    + ".reg td.segna{outline:2px solid #b42318;outline-offset:-2px}"
    + ".reg .del{float:left;margin-right:5px;font:9pt Arial,sans-serif;border:1px solid #bbb;border-radius:4px;background:#fff;cursor:pointer}"
    + ".reg .mk{display:inline-block;margin-left:4px;font:bold 10pt Arial,sans-serif;vertical-align:middle}"
    + ".reg .mk.ok{color:#1a7f37}.reg .mk.ko{color:#b42318;cursor:pointer;border:1px solid #b42318;border-radius:3px;padding:0 3px}"
    + ".reg .mk.at{color:#888;font-weight:normal}"
    + ".reg .sel{width:12mm;background:#fff;font:8pt Arial,sans-serif;text-transform:none}"
    + ".reg .sel input{width:16px;height:16px;cursor:pointer}"
    + ".reg tr.fuori td{opacity:.4}.reg tr.fuori td.sel{opacity:1}"
    + ".ed-inp{width:100%;min-width:24mm;font:10pt Arial,sans-serif;padding:2px 3px;border:1px solid #4472c4;border-radius:3px;background:#fff}"
    + "textarea.ed-inp{min-height:16mm;resize:vertical}"
    + "@media print{body{padding:0}.barra{display:none}.del{display:none}.reg .mk{display:none}.reg .sel{display:none}.reg tr.fuori{display:none}"
    + ".reg td.manca{background:none}.reg td.manca::after{content:none}.reg td.ed:hover,.reg td.segna{outline:none}}"
    + "</style></head><body>"
    + "<div class='barra'>"
    + "<label>Dal<input type='date' id='ab-dal' value='" + esc(dal) + "'></label>"
    + "<label>Al<input type='date' id='ab-al' value='" + esc(al) + "'></label>"
    + "<button id='ab-riga'>+ Aggiungi riga</button>"
    + "<button id='ab-stampa' class='primario'>Stampa</button>"
    + "<button id='ab-chiudi'>Chiudi</button>"
    + "<span class='stato' id='ab-stato'></span>"
    + "<div class='nota'>Spunta le righe da stampare (la spunta in testa le mette o le toglie tutte). "
    + "Clic su una cella per scriverla o correggerla. Pezzi o peso, ora di inizio e data e ora di fine "
    + "abbattimento il gestionale non li ha: si scrivono qui, e finché ne manca uno in una riga spuntata il foglio non si stampa. "
    + "Sulla carta non resta niente da compilare a penna; «—» dove un dato non si applica. "
    + (SCRIVE ? "Ogni cella si salva da sola appena ne esci: <b style='color:#1a7f37'>✓</b> salvata, "
      + "<b style='color:#b42318'>✗</b> non salvata (clic sulla ✗ per riprovare). Chiudendo, si riprova quello che non è andato."
      : "Sola lettura per il tuo livello: quello che scrivi vale per questa stampa e non si salva.") + "</div>"
    + "</div><div id='ab-foglio'></div></body></html>");
  doc.close();

  var stato = doc.getElementById("ab-stato"), foglio = doc.getElementById("ab-foglio");
  var inDal = doc.getElementById("ab-dal"), inAl = doc.getElementById("ab-al");
  /* Le righe vivono per tutta la finestra, anche cambiando periodo: una cella non salvata resta
     con la sua ✗ e si riprova alla chiusura anche se non e' piu' a schermo. */
  var perPrep = {}, perRiga = {}, nuove = [], nLoc = 0;
  var righe = [], extra = [], segna = false, chiudendo = false, errLettura = "";
  var per = { dal: dal, al: al };
  /* L'ordine si decide al caricamento (`ord`, vedi carica): correggere una scadenza non fa
     saltare la riga sotto il mouse. Le righe aggiunte qui vanno in fondo, nell'ordine in cui
     nascono. */
  function tutte() { return righe.concat(extra).sort(function(x, y) { return x.ord - y.ord; }); }
  /* le sole righe con la spunta: quelle che vanno sulla carta */
  function scelte() { return tutte().filter(function(r) { return !r.fuori; }); }
  function tutteSempre() {
    var o = [], k;
    for (k in perPrep) o.push(perPrep[k]);
    for (k in perRiga) o.push(perRiga[k]);
    return o.concat(nuove.filter(function(r) { return !r.id; }));
  }
  function disegna() {
    tutte().forEach(function(r, i) { r.i = i; });
    foglio.innerHTML = foglioAbbattimento(tutte(), per.dal, per.al, segna);
    /* in testa: accesa se sono tutte spuntate, a metà se solo alcune (un clic le spunta tutte) */
    var testa = foglio.querySelector("[data-sel='tutte']"), ns = scelte().length;
    if (testa) testa.indeterminate = ns > 0 && ns < tutte().length;
  }
  /* Le celle da scrivere prima di stampare, nelle sole righe scelte. Righe aggiunte: la FASE 2
     vuota vale «—». */
  function mancanti() {
    var n = 0;
    scelte().forEach(function(r) {
      ABB_COL.forEach(function(c) { if (!(c.f2 && (!r.f2 || r.extra)) && !r.v[c.k]) n++; });
    });
    return n;
  }
  /* cio' che non e' (ancora) sul database: in corso o andato male */
  function nonSalvate(anche) {
    var o = [];
    tutteSempre().forEach(function(r) {
      for (var k in r.st) if (r.st[k].s === "ko" || (anche && r.st[k].s === "at")) o.push({ r: r, k: k, err: r.st[k].err });
    });
    return o;
  }
  function nomeCella(x) {
    var c = ABB_COL.filter(function(c) { return c.k === x.k; })[0];
    return (x.r.v.tipo || "riga aggiunta") + " · " + (c ? c.lab : x.k);
  }
  function dillo() {
    if (win.closed) return;
    var n = mancanti(), t = tutte().length, fuori = t - scelte().length, ko = nonSalvate().length;
    var ok = 0, at = 0;
    tutteSempre().forEach(function(r) { for (var k in r.st) { if (r.st[k].s === "ok") ok++; if (r.st[k].s === "at") at++; } });
    stato.className = "stato" + ((segna && n) || ko || errLettura ? " ko" : "");
    stato.textContent = (errLettura ? errLettura + " · " : "")
      + (!t ? "Nessun preparato con abbattimento nel periodo: «+ Aggiungi riga» per scriverne uno."
      : righe.length + (righe.length === 1 ? " preparato abbattuto" : " preparati abbattuti") + " nel periodo"
        + (extra.length ? " + " + extra.length + (extra.length === 1 ? " riga aggiunta" : " righe aggiunte") : "")
        + (fuori ? " · " + fuori + (fuori === 1 ? " senza spunta, non si stampa" : " senza spunta, non si stampano") : "")
        + (fuori === t ? " · nessuna riga scelta per la stampa" : n ? " · " + n + (n === 1 ? " dato da scrivere" : " dati da scrivere") + " (celle in rosso)" : " · pronta da stampare"))
      + (at ? " · salvo…" : "") + (ok ? " · " + ok + " ✓ salvat" + (ok === 1 ? "a" : "e") : "")
      + (ko ? " · " + ko + " ✗ non salvat" + (ko === 1 ? "a" : "e") + " (clic sulla ✗ per riprovare)" : "");
  }
  /* Riscrive una cella sola: ridisegnare il foglio sotto il mouse perderebbe il clic sulla cella
     successiva, e una cella che si sta scrivendo non si tocca. */
  function aggiornaCella(r, k) {
    if (win.closed || r.i == null || tutte()[r.i] !== r) return;
    var j = ABB_COL.map(function(c) { return c.k; }).indexOf(k);
    var td = foglio.querySelector("td[data-r='" + r.i + "'][data-c='" + j + "']");
    if (!td || td.querySelector(".ed-inp")) return;
    var x = cellaAbb(r, r.i, j, segna);
    td.className = x.cls; td.innerHTML = x.html;
  }
  /* Dopo la chiusura un errore si dice nella finestra del gestionale, una volta sola. */
  var avvisoDopo = 0;
  function avvisaDopoChiusura() {
    clearTimeout(avvisoDopo);
    avvisoDopo = setTimeout(function() {
      var ko = nonSalvate();
      if (!ko.length || !win.closed) return;
      alert("Scheda di abbattimento chiusa con " + ko.length + (ko.length === 1 ? " modifica NON salvata" : " modifiche NON salvate")
        + ":\n" + ko.slice(0, 8).map(function(x) { return "· " + nomeCella(x) + " — " + x.err; }).join("\n")
        + (ko.length > 8 ? "\n…" : "") + "\n\nRiapri la scheda e riscrivile.");
    }, 300);
  }
  /* Salva UNA cella. Le richieste di una riga vanno in fila (la riga aggiunta nasce alla prima, e
     le altre devono sapere il suo numero); se nel frattempo la cella e' stata riscritta, l'esito
     vecchio non tocca il segno di quella nuova. */
  function salva(r, k, keepalive) {
    if (!SCRIVE) return Promise.resolve();
    var cella = r.st[k] = { s: "at", v: r.v[k] || "" };
    aggiornaCella(r, k); dillo();
    r.coda = (r.coda || Promise.resolve()).then(function() {
      if (r.tolta) return;
      var corpo = { campo: k, valore: cella.v };
      if (r.prep) corpo.prep = r.id; else if (r.id) corpo.riga = r.id;
      return inviaAbb("POST", "/api/abbattimento", corpo, keepalive).then(function(j) {
        if (!r.prep && !r.id) { r.id = j.riga; perRiga[j.riga] = r; }
        if (r.st[k] === cella) { cella.s = "ok"; cella.err = ""; }
      }, function(e) {
        if (r.st[k] === cella) { cella.s = "ko"; cella.err = e.message; }
      });
    }).then(function() {
      aggiornaCella(r, k); dillo();
      if (win.closed && cella.s === "ko") avvisaDopoChiusura();
    });
    return r.coda;
  }
  /* Riprova tutto cio' che non e' andato e aspetta anche quello in corso: risolve con cio' che
     resta non salvato. */
  function riprova(keepalive) {
    nonSalvate().forEach(function(x) { salva(x.r, x.k, keepalive); });
    return Promise.all(tutteSempre().map(function(r) { return r.coda || null; }))
      .then(function() { return nonSalvate(); });
  }

  foglio.onclick = function(e) {
    /* la spunta di una riga, o quella in testa che le mette o le toglie tutte */
    var sel = e.target.closest("[data-sel]");
    if (sel) {
      e.stopPropagation();
      var k = sel.getAttribute("data-sel");
      if (k === "tutte") tutte().forEach(function(r) { r.fuori = !sel.checked; });
      else {
        var rs = tutte()[+k];
        if (!rs) return;
        rs.fuori = !sel.checked;
      }
      disegna(); dillo();
      return;
    }
    var rip = e.target.closest("[data-riprova]");
    if (rip) {
      e.stopPropagation();
      var rr = tutte()[+rip.getAttribute("data-r")];
      if (rr) salva(rr, rip.getAttribute("data-riprova"));
      return;
    }
    var del = e.target.closest("[data-del]");
    if (del) {
      var r0 = tutte()[+del.getAttribute("data-del")];
      if (!r0) return;
      var pieno = ABB_COL.some(function(c) { return r0.v[c.k]; });
      if (pieno && !win.confirm("Togliere la riga «" + (r0.v.tipo || "senza nome") + "» dalla scheda?")) return;
      var via = function() {
        r0.tolta = true;
        extra = extra.filter(function(x) { return x !== r0; });
        nuove = nuove.filter(function(x) { return x !== r0; });
        if (r0.id) delete perRiga[r0.id];
        disegna(); dillo();
      };
      /* dopo le sue richieste in corso: una riga che sta nascendo si toglie appena ha un numero */
      (r0.coda || Promise.resolve()).then(function() {
        if (!r0.id || !SCRIVE) return via();
        return inviaAbb("DELETE", "/api/abbattimento?riga=" + r0.id).then(via, function(err) {
          win.alert("Non riesco a togliere la riga: " + err.message + ". È ancora salvata: riprova.");
        });
      });
      return;
    }
    var td = e.target.closest("td.ed");
    if (!td) return;
    var i = +td.getAttribute("data-r"), j = +td.getAttribute("data-c"), r = tutte()[i], c = ABB_COL[j];
    if (!r || !c) return;
    editaInLinea(doc, td, c.t, r.v[c.k], function(v) {
      var prima = r.v[c.k] || "";
      r.v[c.k] = v;
      var x = cellaAbb(r, i, j, segna);
      td.className = x.cls; td.innerHTML = x.html;
      if (v !== prima) salva(r, c.k); else dillo();
    });
  };
  doc.getElementById("ab-riga").onclick = function() {
    var r = { lid: "n" + (++nLoc), extra: true, f2: true, v: {}, st: {}, ord: 1e9 + nLoc };
    nuove.push(r); extra.push(r);
    disegna(); dillo();
  };
  doc.getElementById("ab-stampa").onclick = function() {
    /* una riga aggiunta e lasciata vuota non e' niente: si toglie, non si stampa */
    extra = extra.filter(function(r) { return r.id || ABB_COL.some(function(c) { return r.v[c.k]; }); });
    nuove = nuove.filter(function(r) { return extra.indexOf(r) >= 0 || r.id; });
    segna = true;
    disegna(); dillo();
    if (!tutte().length) { stato.className = "stato ko"; stato.textContent = "Niente da stampare: il foglio non ha righe."; return; }
    if (!scelte().length) { stato.className = "stato ko"; stato.textContent = "Niente da stampare: spunta almeno una riga."; return; }
    var n = mancanti();
    if (n) {
      stato.className = "stato ko";
      stato.textContent = "Mancano " + n + (n === 1 ? " dato" : " dati") + ": clic sulle celle in rosso per scriverli, poi Stampa.";
      var p = foglio.querySelector("td.manca");
      if (p && p.scrollIntoView) p.scrollIntoView({ block: "center" });
      return;
    }
    win.print();
  };
  /* Chiudi: prima si riprova cio' che non e' salvato; se resta qualcosa, si dice cosa. */
  doc.getElementById("ab-chiudi").onclick = function() {
    if (!SCRIVE) { chiudendo = true; win.close(); return; }
    stato.className = "stato"; stato.textContent = "Salvo le modifiche rimaste…";
    riprova().then(function(ko) {
      if (win.closed) return;
      if (!ko.length) { chiudendo = true; win.close(); return; }
      dillo();
      if (win.confirm(ko.length + (ko.length === 1 ? " modifica non si è salvata" : " modifiche non si sono salvate") + ":\n"
          + ko.slice(0, 8).map(function(x) { return "· " + nomeCella(x) + " — " + x.err; }).join("\n")
          + (ko.length > 8 ? "\n…" : "") + "\n\nChiudere comunque? Andranno perse.")) { chiudendo = true; win.close(); }
    });
  };
  /* La ✕ della finestra: si riprova da qui (le richieste partono dal gestionale e arrivano anche
     a finestra chiusa) e il browser chiede conferma; se poi non riesce, lo dice il gestionale. */
  win.addEventListener("beforeunload", function(e) {
    if (chiudendo || !SCRIVE || !nonSalvate(true).length) return;
    riprova(true).then(function(ko) { if (ko.length) avvisaDopoChiusura(); });
    e.preventDefault();
    e.returnValue = "Ci sono modifiche non salvate.";
    return e.returnValue;
  });
  /* ...e quando la finestra va via davvero: il tentativo di prima puo' essere gia' fallito mentre
     il browser chiedeva conferma, e a quel punto nessuno vedrebbe piu' la ✗ */
  win.addEventListener("pagehide", function() {
    if (chiudendo || !SCRIVE || !nonSalvate(true).length) return;
    riprova(true).then(function(ko) { if (ko.length) avvisaDopoChiusura(); });
  });
  /* Il periodo si ricarica da solo, appena una data e' scelta */
  inDal.onchange = inAl.onchange = function() { carica(inDal.value, inAl.value); };

  /* Tutte le pagine dell'elenco nel periodo (l'API ne dà 50 per volta): nome, lotto, data e
     conservazione ci sono già. Il dettaglio di ogni scheda serviva per le materie prime, che
     dal 13/10 (D-128) sulla scheda non vanno più. */
  function elenco(d, a, pagina, acc) {
    var url = "/api/preparazioni?pagina=" + pagina + (d ? "&dal=" + encodeURIComponent(d) : "")
      + (a ? "&al=" + encodeURIComponent(a) : "");
    return apiFetch(url).then(function(r) {
      var lista = acc.concat(r.schede || []);
      var pp = r.per_pagina || 50;
      return (r.schede || []).length === pp && lista.length < (r.totale || 0)
        ? elenco(d, a, pagina + 1, lista) : lista;
    });
  }
  /* I valori di una riga: quello che il gestionale ricava, poi quello che e' salvato, poi le celle
     scritte qui che sul database non ci sono ancora (in corso o con la ✗). */
  function componi(r, base, salvati) {
    var v = {}, k;
    for (k in base) v[k] = base[k];
    for (k in salvati || {}) v[k] = salvati[k];
    for (k in r.st) if (r.st[k].s !== "ok") v[k] = r.st[k].v;
    r.v = v;
    return r;
  }
  function rigaDi(sc, salvati) {
    var k = consDi(sc), prep = String(sc.data_prep || "").slice(0, 10), f2 = k.cons === "-18";
    var base = { tipo: sc.nome || "", ident: sc.lotto_interno ? "Lotto " + sc.lotto_interno : "",
      pezzi: "", scad: sommaGiorni(prep, GIORNI_SCADENZA["+2"]), abb: prep, ini: "", fine: "",
      surg: f2 ? prep : "", scad2: f2 ? sommaGiorni(prep, GIORNI_SCADENZA["-18"]) : "" };
    var r = perPrep[sc.id] || (perPrep[sc.id] = { prep: true, id: sc.id, st: {} });
    r.f2 = f2; r.creato = String(sc.creato || "");
    return componi(r, base, salvati);
  }
  var giro = 0;
  function carica(d, a) {
    if (d && a && d > a) { stato.className = "stato ko"; stato.textContent = "La data «Dal» viene dopo «Al»."; return; }
    var mio = ++giro;
    stato.className = "stato";
    stato.textContent = "Carico le schede…";
    var scritto = inviaAbb("GET", "/api/abbattimento?dal=" + encodeURIComponent(d || "") + "&al=" + encodeURIComponent(a || ""))
      .then(function(j) { return { j: j }; }, function(e) { return { err: e.message }; });
    var schede = elenco(d, a, 1, [])
      .then(function(schede) { return schede.filter(function(sc) { return consDi(sc).abb; }); });
    Promise.all([schede, scritto])
      .then(function(res) {
        if (win.closed || mio !== giro) return;
        var det = res[0], sv = res[1].j || { prep: {}, righe: [] };
        /* Senza quanto gia' scritto il foglio si mostra lo stesso, ma lo dice: riscrivere sopra
           a dati che non si vedono e' il modo di perderli */
        errLettura = res[1].err ? "⚠ Non riesco a leggere quanto già scritto (" + res[1].err + ")" : "";
        per = { dal: d, al: a };
        righe = det.map(function(sc) { return rigaDi(sc, (sv.prep[sc.id] || {}).campi); });
        extra = (sv.righe || []).map(function(x) {
          var r = perRiga[x.id] || (perRiga[x.id] = { extra: true, f2: true, id: x.id, st: {} });
          return componi(r, {}, x.campi);
        }).concat(nuove.filter(function(r) { return !r.id; }));
        /* D-128: dalla scadenza più recente; a parità dall'abbattimento più recente, poi dalla
           scheda creata per ultima. Una data che manca va in fondo. Righe aggiunte e preparati
           insieme: la carta segue le date, non da dove viene la riga. */
        righe.concat(extra.filter(function(r) { return r.id; })).sort(function(x, y) {
          return piuRecente(x.v.scad, y.v.scad) || piuRecente(x.v.abb, y.v.abb)
            || piuRecente(x.creato || String(x.id), y.creato || String(y.id));
        }).forEach(function(r, i) { r.ord = i; });
        disegna(); dillo();
      })
      .catch(function(e) { if (mio === giro) { stato.className = "stato ko"; stato.textContent = "Errore: " + e.message; } });
  }
  carica(dal, al);
  win.focus();
}

/* Classe e contenuto di una cella scrivibile, col segno del salvataggio: servono al foglio intero
   e alla sola cella appena scritta, che si aggiorna sul posto. */
/* Per ordinare dal più recente: la data maggiore prima, quella vuota in fondo */
function piuRecente(a, b) {
  a = a || ""; b = b || "";
  return a === b ? 0 : !a ? 1 : !b ? -1 : a > b ? -1 : 1;
}
function cellaAbb(r, i, j, segna) {
  /* una riga senza spunta non si stampa: i suoi vuoti non si segnano */
  segna = segna && !r.fuori;
  var c = ABB_COL[j], v = r.v[c.k] || "", opz = c.f2 && r.extra, st = r.st && r.st[c.k];
  var mk = !st ? "" : st.s === "ok" ? "<span class='mk ok' title='Salvato'>✓</span>"
    : st.s === "ko" ? "<span class='mk ko' data-riprova='" + c.k + "' data-r='" + i + "' title='Non salvato: "
      + esc(st.err || "errore") + ". Clic per riprovare'>✗</span>"
    : "<span class='mk at' title='Salvo…'>…</span>";
  return { cls: (j === 0 ? "prod " : j === 1 ? "id " : "") + "ed" + (!v && !opz ? " manca" + (segna ? " segna" : "") : ""),
    html: (j === 0 && r.extra ? "<button class='del' data-del='" + i + "' title='Togli questa riga'>✕</button>" : "")
      + (v ? valStampa(c.t, v) : opz ? "—" : "") + mk };
}
function foglioAbbattimento(righe, dal, al, segna) {
  var nScelte = righe.filter(function(r) { return !r.fuori; }).length;
  /* la spunta sta in una colonna solo a schermo: sulla carta non c'è, e le righe senza non escono */
  var riga = function(r, i) {
    return "<tr" + (r.fuori ? " class='fuori'" : "") + "><td class='sel'><input type='checkbox' data-sel='" + i + "'"
      + (r.fuori ? "" : " checked") + " title='Spunta per stamparla'></td>" + ABB_COL.map(function(c, j) {
      /* FASE 2 di un preparato che non va a -18: non si applica, barrata e ferma */
      if (c.f2 && !r.f2) return "<td class='na'>—</td>";
      var x = cellaAbb(r, i, j, segna);
      return "<td class='" + x.cls + "' data-r='" + i + "' data-c='" + j + "' title='Clic per scrivere o correggere'>" + x.html + "</td>";
    }).join("") + "</tr>";
  };
  return "<table class='testa'><tr>"
    + "<td class='lat'>SERTOURIST SRL<br>TUKA BEACH</td>"
    + "<td class='tit'>Scheda di controllo prodotti abbattuti e stoccati</td>"
    + "<td class='pic'>Ed. 01<br>Rev. 00</td>"
    + "<td class='pic'>Stampata il<br>" + esc(fData(isoD(new Date()))) + "</td>"
    + "</tr></table>"
    + "<div class='periodo'>Periodo: " + (dal ? "dal " + esc(fData(dal)) + " " : "") + (al ? "al " + esc(fData(al)) : "")
    + " &nbsp;·&nbsp; la FASE 2 si compila solo per i prodotti a -18°C</div>"
    + "<table class='reg'><thead>"
    + "<tr><th rowspan='2' class='sel' title='Le righe da stampare'><input type='checkbox' data-sel='tutte'"
    + (nScelte === righe.length ? " checked" : "") + " title='Spunta o togli tutte'><br>Stampa</th>"
    + "<th class='fase' style='width:13%'>FASE 1</th>"
    + "<th rowspan='2' style='width:19%'>Identificazione del prodotto abbattuto tramite fattura o documento di trasporto</th>"
    + "<th rowspan='2' style='width:8%'>N° pezzi (o peso complessivo) del prodotto abbattuto</th>"
    + "<th rowspan='2' style='width:9%'>Data abbattimento</th>"
    + "<th rowspan='2' style='width:9%'>Data scadenza del prodotto abbattuto</th>"
    + "<th rowspan='2' style='width:9%'>Ora inizio abbattimento</th>"
    + "<th rowspan='2' style='width:10%'>Data e ora fine abbattimento</th>"
    + "<th class='fase' style='width:12%'>FASE 2</th>"
    + "<th rowspan='2' style='width:11%'>Data di scadenza del prodotto surgelato</th></tr>"
    + "<tr><th>Tipo di prodotto abbattuto</th>"
    + "<th>Data del surgelamento del prodotto nel congelatore a -20°C</th></tr>"
    + "</thead><tbody>"
    + righe.map(riga).join("")
    + "</tbody></table>";
}

/* ============================================================ STAMPA ETICHETTA */
/* Etichetta da applicare al contenitore: non il Mod 9.01, solo i dati che servono in
 * cella/frigo. Formato 50×30 mm, orizzontale (16/10, Walter: il rotolo dell'etichettatrice
 * è 5×3 cm; prima 62×100 mm Brother QL). Se cambia il rotolo si tocca solo ETICHETTA_MM:
 * il testo si adatta, ma sotto ~40×25 mm non entra più nemmeno al carattere minimo. */
var ETICHETTA_MM = { w: 50, h: 30 };
/* Scadenza proposta: giorni dalla data di preparazione, per modalità di conservazione.
 * Temperatura ambiente: nessuna regola data dal cliente, si propone come il +2 e si corregge
 * a mano sull'etichetta. */
var GIORNI_SCADENZA = { "+2": 3, "-18": 12, "amb": 3 };

/* Somma giorni a una data YYYY-MM-DD in UTC: niente slittamenti di fuso o ora legale */
function sommaGiorni(iso, n) {
  var p = String(iso || "").slice(0, 10).split("-");
  var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
  return p.length === 3 && !isNaN(d) ? d.toISOString().slice(0, 10) : "";
}

/* iPhone/iPad (Safari, Bluefy…): window.open() non da' una finestra su cui scrivere (Bluefy apre la pagina
 * iniziale di Google, Safari un'altra scheda). L'etichetta si apre in un riquadro a tutto schermo DENTRO la
 * pagina: stesso sito, quindi il Bluetooth e la stampa funzionano allo stesso modo. */
function ePiattaformaApple() {
  var ua = String((navigator && navigator.userAgent) || "");
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
}

function stampaEtichetta(id) {
  var win, chiudi, chiusa = false;
  if (ePiattaformaApple()) {
    var vel = document.createElement("div");
    vel.id = "tr-vel-etichetta";
    vel.style.cssText = "position:fixed;left:0;top:0;right:0;bottom:0;z-index:100000;background:#e5e7eb";
    var fr = document.createElement("iframe");
    fr.style.cssText = "border:0;width:100%;height:100%;display:block;background:#fff";
    fr.setAttribute("allow", "bluetooth; serial");
    vel.appendChild(fr);
    document.body.appendChild(vel);
    win = fr.contentWindow;
    chiudi = function() {
      chiusa = true;
      try { win._nbClient && win._nbClient.disconnect(); } catch (e) {}
      try { window._nbClient && window._nbClient.disconnect(); } catch (e) {}
      if (vel.parentNode) vel.parentNode.removeChild(vel);
    };
  } else {
    /* La finestra si apre subito, dentro il click: aperta dopo il fetch il browser la
       tratta come popup non richiesto e la blocca */
    win = window.open("", "_blank", "width=480,height=680");
    if (!win) { alert("Abilita i popup per stampare l'etichetta."); return; }
    chiudi = function() { chiusa = true; win.close(); };
  }
  win.document.write("<!DOCTYPE html><html lang='it'><head><meta charset='utf-8'><title>Etichetta</title></head>"
    + "<body style='font-family:Arial,Helvetica,sans-serif;padding:24px;color:#555'>Carico…</body></html>");
  win.document.close();
  apiFetch("/api/preparazione?id=" + id)
    .then(function(d) { if (!chiusa && !win.closed) scriviEtichetta(win, d.scheda, chiudi); })
    .catch(function(e) {
      /* l'errore si scrive nella finestra stessa: su telefono chiuderla o fare un alert nell'altra scheda
         lascia solo «Carico…» e nessuna spiegazione */
      try {
        win.document.body.innerHTML = "";
        var p = win.document.createElement("p");
        p.style.cssText = "font-family:Arial,Helvetica,sans-serif;padding:24px;color:#b42318;font-weight:600";
        p.textContent = "Errore con l'etichetta: " + ((e && e.message) || e);
        win.document.body.appendChild(p);
        var bc = win.document.createElement("button");
        bc.textContent = "Chiudi"; bc.style.cssText = "margin:0 24px;font:inherit;padding:8px 16px";
        bc.onclick = chiudi;
        win.document.body.appendChild(bc);
      } catch (x) { chiudi(); alert("Errore caricamento scheda: " + ((e && e.message) || e)); }
    });
}

function scriviEtichetta(win, sc, chiudi) {
  var ck = consDi(sc), m18 = ck.cons === "-18";
  var prep = String(sc.data_prep || "").slice(0, 10);
  var giorni = GIORNI_SCADENZA[ck.cons];
  var W = ETICHETTA_MM.w, H = ETICHETTA_MM.h;
  /* Chiave sconosciuta stampata com'è: un allergene non si scarta mai in silenzio */
  var allergeni = (sc.allergeni || []).map(function(k) { return ALLERG_MAP[k] ? ALLERG_MAP[k].lab : k; });
  var haModulo = typeof EtichettaNiimbot !== "undefined";
  var niimbotOk = haModulo && EtichettaNiimbot.supportato(win);
  /* Il modulo c'e' ma il browser non ha Bluetooth ne' USB (Safari, iPhone, iPad, Firefox): niente pulsante che
     porterebbe alla stampa di sistema, dove la B1 Pro non compare. Si dice cosa fare. */
  var senzaBt = haModulo && !niimbotOk;
  var doc = win.document;
  doc.open();
  doc.write("<!DOCTYPE html><html lang='it'><head><meta charset='utf-8'>"
    /* SENZA QUESTO TAG Android apre la pagina larga come un desktop (980 px) e la rimpicciolisce: tutto sembra minuscolo e il pulsante
       si trova solo ingrandendo (Walter, 09/11). */
    + "<meta name='viewport' content='width=device-width,initial-scale=1,viewport-fit=cover'>"
    + "<title>Etichetta — " + esc(sc.nome) + "</title>"
    + "<style>"
    + "@page{size:" + W + "mm " + H + "mm;margin:0}"
    + "*{box-sizing:border-box}"
    + "html,body{margin:0;padding:0}"
    /* UNA SOLA VIDEATA (09/11, Walter: «troppo zoomata, il pulsante Stampa sta sotto e non esce subito»). La pagina e' alta quanto lo schermo e non scorre:
       in alto il titolo, al centro l'ANTEPRIMA che prende tutto lo spazio che avanza (lo zoom lo calcola adatta() sull'altezza E sulla larghezza),
       sotto i campi, e in fondo il pulsante «Stampa». L'altezza la fissa adatta() in pixel (innerHeight): sul telefono 100vh e' piu' alto dello
       schermo visibile quando c'e' la barra dell'indirizzo, e il pulsante finiva sotto. */
    + "body{font-family:Arial,Helvetica,sans-serif;color:#111;background:#e5e7eb;font-size:16px;-webkit-text-size-adjust:100%;"
    +   "display:flex;flex-direction:column;height:100vh;height:100dvh;overflow:hidden}"
    + ".top{flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 12px 6px 16px;"
    +   "background:#fff;border-bottom:1px solid #d1d5db;min-height:52px}"
    + ".top .tit{min-width:0;display:flex;flex-direction:column;line-height:1.2}"
    + ".top .tit b{font-size:17px}"
    + ".top .tit span{font-size:14px;color:#555;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
    + ".top button{flex:none;font:inherit;font-size:16px;font-weight:600;min-height:42px;padding:0 14px;border:1px solid #9ca3af;border-radius:10px;background:#fff;color:#111}"
    + ".anteprima{flex:1 1 0;min-height:0;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:8px 16px;overflow:hidden}"
    + ".anteprima .cap{flex:none;font-size:13px;color:#374151;text-align:center}"
    /* H-1: con l'altezza esatta del foglio l'arrotondamento può far uscire una seconda etichetta bianca */
    + ".et{flex:none;display:flex;flex-direction:column;width:" + W + "mm;height:" + (H - 1) + "mm;padding:1.2mm 1.5mm;overflow:hidden;"
    + "margin:0;background:#fff;box-shadow:0 1px 6px rgba(0,0,0,.35);font-size:8pt;line-height:1.15}"
    /* a schermo 50×30 mm sono un francobollo: l'anteprima si ingrandisce, la stampa no. Lo zoom esatto lo calcola adatta(); questo e' il valore di partenza. */
    + "@media screen{.et{zoom:1.7}}"
    + ".barra{flex:none;padding:6px 16px 0}"
    + ".campi{display:grid;grid-template-columns:1fr 1fr;gap:6px 12px}"
    + ".barra label{display:flex;flex-direction:column;gap:3px;min-width:0;font-size:14px;font-weight:600;color:#1f2937}"
    + ".barra label[hidden]{display:none}"
    + ".barra input,.barra select{font:inherit;font-size:17px;font-weight:400;min-height:46px;padding:4px 10px;border:1px solid #9ca3af;border-radius:10px;color:#111;background:#fff;width:100%;min-width:0}"
    + ".copie{display:flex;gap:6px}"
    + ".copie input{text-align:center;font-weight:700;padding:4px 2px}"
    + ".copie button{flex:none;width:46px;min-height:46px;font:inherit;font-size:24px;line-height:1;border:1px solid #9ca3af;border-radius:10px;background:#fff;color:#111;padding:0}"
    + ".nota{font-size:12px;color:#4b5563;margin:6px 0 0}"
    /* schermo basso: la nota esplicativa lascia il posto all'anteprima */
    + "@media (max-height:760px){.nota{display:none}}"
    + ".avviso{flex:none;margin:8px 16px 0;padding:8px 12px;font-size:15px;color:#7a1a10;background:#fee4e2;border:1px solid #f4a7a0;border-radius:10px;font-weight:600}"
    + ".avviso[hidden]{display:none}"
    /* LA BARRA IN FONDO: l'ultimo pezzo della videata, mai sotto la piega. Il pulsante e' largo quanto lo schermo e alto abbastanza da non sbagliare il tocco. */
    + ".azioni{flex:none;padding:8px 16px calc(8px + env(safe-area-inset-bottom));background:#fff;border-top:1px solid #d1d5db;box-shadow:0 -4px 14px rgba(0,0,0,.12)}"
    + ".azioni .avviso{margin:0 0 6px}"
    + ".stato{font-size:14px;line-height:1.3;color:#374151;margin:0 0 6px;padding:6px 10px;background:#f3f4f6;border-radius:10px}"
    + ".stato[hidden]{display:none}"
    + ".stato.err{color:#7a1a10;background:#fee4e2;font-weight:600}"
    + ".primario{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:60px;font:inherit;font-size:22px;font-weight:700;"
    +   "border:0;border-radius:14px;background:#1d4ed8;color:#fff;cursor:pointer;letter-spacing:.2px}"
    + ".primario svg{width:26px;height:26px;flex:none}"
    + ".primario:active{background:#1e3a8a}"
    + ".primario:disabled{background:#6b7280;cursor:default}"
    + ".nome{font-size:1.3em;font-weight:700;line-height:1;text-transform:uppercase;overflow-wrap:anywhere}"
    + ".lotto{overflow-wrap:anywhere}"
    + ".riga{display:flex;justify-content:space-between;gap:1.5mm;white-space:nowrap;border-top:.25mm solid #000;margin-top:.5mm;padding-top:.3mm}"
    + ".riga b{font-weight:700}"
    + ".scad{font-size:1.2em;font-weight:700}"
    + ".sez{border-top:.25mm solid #000;margin-top:.5mm;padding-top:.3mm}"
    + ".all{font-weight:700;text-transform:uppercase}"
    + ".cons{margin-top:auto;font-weight:700}"
    /* la riga a penna del decongelamento: il filo arriva fino al bordo dell'etichetta */
    + ".dec{display:flex;align-items:flex-end;gap:1mm;margin-top:.3mm;white-space:nowrap}"
    + ".dec i{flex:1;min-width:10mm;height:2.5mm;border-bottom:.25mm solid #000}"
    /* solo a schermo (09/10, «mai nulla a penna»): le date si toccano per correggerle; una data che
       manca si dice, e la stampa non parte */
    + ".ed{cursor:pointer;border-radius:1mm;text-decoration:underline dotted #4472c4;text-underline-offset:.4mm}"
    + ".ed:hover{outline:.5mm solid #4472c4}"
    + ".manca{color:#b42318;font-weight:400;font-style:italic;font-size:.85em}"
    + ".ed-inp{font:inherit;font-size:10pt;max-width:100%;padding:1px 2px;border:1px solid #4472c4;border-radius:3px}"
    /* TELEFONO IN ORIZZONTALE (altezza < 520 px): due colonne, anteprima a sinistra, campi e «Stampa» a destra: stanno nella stessa videata */
    + "@media (orientation:landscape) and (max-height:520px){body{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:auto auto 1fr auto}"
    +   ".top,.avviso{grid-column:1/-1}.anteprima{grid-column:1;grid-row:3/5}.barra{grid-column:2;grid-row:3;overflow:auto}.azioni{grid-column:2;grid-row:4}.nota{display:none}}"
    /* tablet e computer: la videata resta una colonna centrale */
    + "@media (min-width:700px) and (min-height:521px){body{width:760px;max-width:100%;margin:0 auto}}"
    + "@media print{html,body{height:auto!important;overflow:visible!important;display:block!important;width:auto!important;background:#fff}"
    +   ".top,.barra,.azioni,.anteprima .cap,.avviso{display:none!important}"
    +   ".anteprima{display:block;padding:0;overflow:visible}.et{margin:0;box-shadow:none}.ed{text-decoration:none}.ed:hover{outline:none}}"
    + "</style></head><body>"
    + "<div class='top'><div class='tit'><b>Etichetta</b><span>" + esc(sc.nome) + "</span></div>"
    + "<button id='b-chiudi' type='button' aria-label='Chiudi la pagina dell’etichetta'>✕ Chiudi</button></div>"
    + "<div class='avviso' id='avviso' hidden>Il testo non entra nell'etichetta nemmeno al carattere minimo: controlla l'anteprima prima di stampare.</div>"
    + "<div class='anteprima' id='anteprima'><div class='cap'>Anteprima · tocca una data per correggerla</div>"
    + "<div class='et' id='et'>"
    + "<div class='nome'>" + esc(sc.nome) + "</div>"
    + "<div class='lotto'>Lotto: <b>" + esc(sc.lotto_interno || "") + "</b></div>"
    /* preparazione e abbattimento sulla stessa riga: in 30 mm di altezza ogni riga conta */
    + "<div class='riga'><span>Prep. <b>" + esc(fData(prep)) + "</b></span>"
    + (ck.abb ? "<span>Abb. <b id='v-abb' class='ed' data-ed='in-abb' title='Clic per correggere'></b></span>" : "")
    + "</div>"
    + "<div class='riga scad'><span>SCADENZA</span><span id='v-scad' class='ed' data-ed='in-scad' title='Clic per correggere'></span></div>"
    + "<div class='sez'>Allergeni: " + (allergeni.length
        ? "<span class='all'>" + esc(allergeni.join(", ")) + "</span>"
        : "nessuno dichiarato") + "</div>"
    + "<div class='sez cons'>" + (m18
        ? "Conservare a -18°C. Decongelato: +2°C, max 24 ore"
        : ck.cons === "amb" ? "Conservare a temperatura ambiente" : "Conservare a +2°C") + "</div>"
    /* Decongelamento (D-128, 13/10, Walter): si scrive A PENNA, quando si decongela — l'etichetta
       si stampa prima, quando il preparato va a -18. Unica eccezione a «mai nulla a penna» (D-105):
       la riga esce sempre, vuota. Prima (09/10) era un campo data e ora da scrivere prima di stampare,
       e vuoto la riga non si stampava. */
    + (m18 ? "<div class='dec' id='dec'>Decongelato il <i></i></div>" : "")
    + "</div></div>"
    + "<div class='barra'><div class='campi'>"
    /* Senza abbattimento la data resta, vuota e nascosta: l'etichetta non stampa la riga */
    + "<label" + (ck.abb ? "" : " hidden") + ">Data abbattimento<input type='date' id='in-abb' value='" + (ck.abb ? esc(prep) : "")
    + "' min='" + esc(prep) + "'></label>"
    + "<label>Data scadenza<input type='date' id='in-scad' value='" + esc(sommaGiorni(prep, giorni)) + "' min='" + esc(prep) + "'></label>"
    /* Stampa diretta sulla NIIMBOT (D-226): senza PDF e senza l'app. Solo dove il browser sa fare
       Bluetooth o USB; altrove (Safari, iPhone, iPad) un messaggio dice di usare Chrome o Edge: la stampa di sistema non vede la B1 Pro. */
    + (niimbotOk
        ? "<label>Collegamento<select id='in-via'><option value='ble'>Bluetooth</option><option value='usb'>Cavo USB</option></select></label>"
          + "<label>Copie<span class='copie'><button type='button' id='in-meno' aria-label='Una copia in meno'>−</button>"
          + "<input type='number' id='in-copie' inputmode='numeric' min='1' max='50' value='1' aria-label='Numero di copie'>"
          + "<button type='button' id='in-piu' aria-label='Una copia in più'>+</button></span></label>"
        : "")
    + "</div>"
    + "<div class='nota'>Scadenza proposta: preparazione + " + giorni + " giorni"
    + (m18 ? " (conservazione a -18°C)" : ck.cons === "amb" ? " (temperatura ambiente: verifica la data)" : "")
    + ". Tocca una data dell'etichetta, o qui sopra, per correggerla prima di stampare."
    + (m18 ? " «Decongelato il» esce con la riga vuota: si scrive a penna quando si decongela." : "") + "</div>"
    + "</div>"
    /* La barra in fondo: cosa manca / com'e' andata, e il pulsante. Ultimo pezzo della videata: si vede subito, senza scorrere. */
    + "<div class='azioni' id='azioni'>"
    + "<div class='avviso' id='manca' hidden></div>"
    + "<div class='stato' id='st-niimbot' role='status' aria-live='polite' hidden></div>"
    + (niimbotOk
        ? "<button id='b-niimbot' type='button' class='primario'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>"
          + "<path d='M6 9V3h12v6'/><path d='M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2'/><rect x='6' y='14' width='12' height='7'/></svg>Stampa</button>"
        : senzaBt
          ? "<div class='avviso' id='senza-bt'>Questo dispositivo non può stampare sull'etichettatrice. Apri il gestionale con Chrome o Edge da PC o Android.</div>"
          : "<button id='b-stampa' type='button' class='primario'>Stampa etichetta</button>")
    + "</div>"
    + "</body></html>");
  doc.close();

  var et = doc.getElementById("et"), avviso = doc.getElementById("avviso"), manca = doc.getElementById("manca");
  var inAbb = doc.getElementById("in-abb"), inScad = doc.getElementById("in-scad");
  /* Data svuotata: a schermo si dice che manca, e la stampa non parte finche' non c'e' */
  function dataEt(v) { return v ? esc(fData(v)) : "<span class='manca'>manca: clic per scriverla</span>"; }
  function aggiorna() {
    var vAbb = doc.getElementById("v-abb");
    if (vAbb) vAbb.innerHTML = dataEt(inAbb.value);
    doc.getElementById("v-scad").innerHTML = dataEt(inScad.value);
    /* Il testo scende finché ci sta tutto: un allergene tagliato in fondo non si deve stampare */
    /* si misura a grandezza vera (zoom 1): sull'iPhone lo zoom dell'anteprima falsa scrollHeight/clientHeight e
       l'avviso usciva anche con l'etichetta a posto. 1px di tolleranza per gli arrotondamenti. */
    var zoom0 = et.style.zoom;
    et.style.zoom = "1";
    for (var pt = 8; pt >= 5; pt -= 0.25) {
      et.style.fontSize = pt + "pt";
      if (et.scrollHeight <= et.clientHeight + 1) break;
    }
    avviso.hidden = et.scrollHeight <= et.clientHeight + 1;
    et.style.zoom = zoom0;
    if (!manca.hidden && inScad.value && (!ck.abb || inAbb.value)) manca.hidden = true;
  }
  inAbb.oninput = inAbb.onchange = aggiorna;
  inScad.oninput = inScad.onchange = aggiorna;
  /* UNA SOLA VIDEATA (09/11, Walter: «di default esce troppo zoomata e il pulsante Stampa sta sotto»). La pagina e' alta quanto lo schermo VISIBILE
     (window.innerHeight: sul telefono 100vh conta anche la barra dell'indirizzo che si nasconde, e il pulsante finiva sotto) e non scorre. L'anteprima
     prende lo spazio che resta tra titolo e campi: lo zoom e' il piu' grande che ci sta sia IN LARGHEZZA sia IN ALTEZZA, cosi' etichetta, campi e
     pulsante si vedono insieme. Non si ingrandisce oltre 2,4 (a 50 mm sono gia' ~450 px) ne' sotto 1. Si ricalcola quando la finestra cambia
     (rotazione, tastiera, barra dell'indirizzo) e quando la barra in fondo cambia altezza (un messaggio d'errore). */
  function adatta() {
    var vv = win.visualViewport;
    var alt = Math.round((vv && vv.height) || win.innerHeight || doc.documentElement.clientHeight || 640);
    doc.body.style.height = alt + "px";
    var area = doc.getElementById("anteprima"), cap = area.querySelector(".cap");
    et.style.zoom = "1";
    var l0 = et.offsetWidth || 189, h0 = et.offsetHeight || 113;
    var cs = win.getComputedStyle ? win.getComputedStyle(area) : null;
    var padX = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 32;
    var padY = cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 16;
    var libL = area.clientWidth - padX, libA = area.clientHeight - padY - (cap ? cap.offsetHeight + 4 : 0);
    var z = 1.7;
    if (libL > 0 && libA > 0) z = Math.max(1, Math.min(2.4, libL / l0, libA / h0));
    et.style.zoom = String(Math.floor(z * 100) / 100);
  }
  try { win.addEventListener("resize", adatta); if (win.visualViewport) win.visualViewport.addEventListener("resize", adatta); } catch (e) { /* senza ridimensionamento l'anteprima resta com'e': la pagina si scrive lo stesso */ }
  /* Clic su una data dell'etichetta: si corregge li', e il campo della barra la segue */
  et.onclick = function(e) {
    var el = e.target.closest("[data-ed]");
    var inp = el && doc.getElementById(el.getAttribute("data-ed"));
    if (!inp) return;
    editaInLinea(doc, el, inp.type, inp.value, function(v) { inp.value = v; aggiorna(); });
  };
  /* Abbattimento e scadenza non si scrivono a penna: senza (l'abbattimento se c'e') non si stampa */
  function pronta() {
    var vuote = [];
    if (ck.abb && !inAbb.value) vuote.push("la data di abbattimento");
    if (!inScad.value) vuote.push("la data di scadenza");
    manca.hidden = !vuote.length;
    if (vuote.length) { manca.textContent = "Manca " + vuote.join(" e ") + ": clic sull'etichetta per scriverla, poi Stampa."; return false; }
    return true;
  }
  var bS = doc.getElementById("b-stampa");
  if (bS) bS.onclick = function() { if (pronta()) win.print(); };

  /* Stampa diretta sulla NIIMBOT: stessi dati dell'anteprima, disegnati su canvas dal modulo */
  var bN = doc.getElementById("b-niimbot");
  if (bN) {
    /* La libreria si scarica ORA, all'apertura: se partisse al tocco il download consumerebbe il tempo
       in cui il browser concede la finestra di scelta della stampante (su iPhone circa 1 s). */
    /* iPhone/iPad: l'etichetta e' in un riquadro, ma TUTTA la parte Bluetooth (libreria, canvas, collegamento)
       gira nella pagina principale: i dati creati nel riquadro sono «di un'altra finestra» e Bluefy li rifiuta
       («writeValue needs an ArrayBuffer or View»). */
    var winBt = ePiattaformaApple() ? window : win;
    try { EtichettaNiimbot.carica(winBt, window.location.origin).catch(function() {}); } catch (e) {}
    var stN = doc.getElementById("st-niimbot"), via = doc.getElementById("in-via");
    function dire(t, errore) { stN.hidden = !t; stN.textContent = t || ""; stN.className = "stato" + (errore ? " err" : ""); }
    bN.onclick = function() {
      if (!pronta()) return;
      var dati = {
        nome: sc.nome, lotto: sc.lotto_interno || "", prep: fData(prep),
        abb: ck.abb ? fData(inAbb.value) : null, scad: fData(inScad.value),
        allergeni: allergeni,
        cons: m18 ? "Conservare a -18°C. Decongelato: +2°C, max 24 ore"
          : ck.cons === "amb" ? "Conservare a temperatura ambiente" : "Conservare a +2°C",
        dec: m18
      };
      bN.disabled = true; bN.dataset.testo = bN.dataset.testo || bN.innerHTML; bN.textContent = "Stampo…"; dire("Preparo la stampa…");
      EtichettaNiimbot.stampa(winBt, dati, {
        via: via.value, copie: doc.getElementById("in-copie").value, base: window.location.origin, stato: dire
      }).then(function(r) {
        dire("Stampata su " + (r.nome || r.modello) + (r.copie > 1 ? " (" + r.copie + " copie)" : "") + (r.misura ? " [" + r.misura + "]" : "") + ".");
      }).catch(function(e) {
        var m = String((e && e.message) || e);
        /* Il tocco e' scaduto durante i tentativi: niente errore, si chiede di toccare ancora */
        if (e && e.serveTocco) { dire("La stampante non risponde" + (e.motivo ? " (" + e.motivo + ")" : "") + ". Tocca ancora «Stampa» per sceglierla dall'elenco."); return; }
        /* La stampante non si vede: quasi sempre e' agganciata a un altro dispositivo (un PC, l'app NIIMBOT) */
        if (/no longer in range|out of range|not in range/i.test(m)) {
          dire("La stampante non si vede: è collegata a un altro dispositivo (PC o app NIIMBOT)? Scollegala, oppure spegni e riaccendi la stampante, poi riprova.", true);
          return;
        }
        /* Bluetooth spento: avviso a parte, la stampa non parte */
        if (e && e.bluetoothSpento) { dire("Attivare Bluetooth", true); try { win.alert("Attivare Bluetooth"); } catch (x) {} return; }
        /* chiudere la finestra di scelta della stampante non e' un guasto */
        dire(/cancel|chosen|no device|NotFound|abort/i.test(m) ? "Nessuna stampante scelta." : "Stampa non riuscita: " + m + ".", !/cancel|chosen|no device|NotFound|abort/i.test(m));
      }).then(function() { bN.disabled = false; if (bN.dataset.testo) bN.innerHTML = bN.dataset.testo; });
    };
  }
  var bC = doc.getElementById("b-chiudi");
  bC.onclick = function() { (chiudi || function() { win.close(); })(); };
  /* copie: − e + accanto al numero (su telefono il campo numerico piccolo e' scomodo) */
  var inCopie = doc.getElementById("in-copie");
  function copie(d) { var v = parseInt(inCopie.value, 10); v = (isNaN(v) ? 1 : v) + d; inCopie.value = Math.max(1, Math.min(50, v)); }
  if (inCopie) { doc.getElementById("in-meno").onclick = function() { copie(-1); }; doc.getElementById("in-piu").onclick = function() { copie(1); }; }
  aggiorna();
  adatta();
  /* i messaggi in fondo cambiano l'altezza della barra: il corpo si rimisura */
  try { if (win.MutationObserver) new win.MutationObserver(adatta).observe(doc.getElementById("azioni"), { childList: true, subtree: true, attributes: true, characterData: true }); } catch (e) { /* idem */ }
  win.focus();
  /* senza Bluetooth (iPhone, Safari) non c'e' nessun pulsante di stampa: niente da mettere a fuoco */
  var fuoco = doc.getElementById("b-niimbot") || doc.getElementById("b-stampa");
  if (fuoco) fuoco.focus();
}

})();
