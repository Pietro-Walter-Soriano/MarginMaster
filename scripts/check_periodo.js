/* MEDUZA · check_periodo.js — il periodo a calendario FILTRA DAVVERO, in tutte le sezioni?
 *
 * Perche' esiste. Un selettore di date e' la modifica piu' facile da fingere: si disegnano
 * due input, si chiama `render()`, e a schermo sembra funzionare. Se l'intervallo non
 * arriva fino agli aggregati, il cliente legge i totali del periodo SBAGLIATO credendo di
 * guardare quello che ha scelto — e non c'e' nessun messaggio d'errore che lo avverta.
 * E' il guasto peggiore di tutti: silenzioso e con un numero plausibile in faccia.
 *
 * Quindi qui non si controlla che gli input esistano: si carica il bundle vero in jsdom sul
 * payload vero di `payload_cache`, si SCRIVE nei due campi data, si clicca Applica e si
 * legge il DOM di OGNI sezione, verificando che i numeri cambino e che coincidano con
 * l'aggregato calcolato in modo indipendente sul payload.
 *
 * Copre anche il bug di fuso trovato scrivendo questa modifica: `toISOString()` su una data
 * locale converte in UTC e su Europe/Rome fa slittare il giorno a quello prima, quindi
 * l'ultimo giorno di dati non entrava in nessuna finestra (D-044).
 *
 * Serve DATABASE_URL_UNPOOLED e private/cruscotto.html (node scripts/web_guscio.js).
 */
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const { JSDOM } = require("jsdom");
const { Client } = require("pg");

const ROOT = process.cwd();
const bundle = require("./bundle.js").appJs(ROOT);   // stesso elenco e stesso ordine del sito (scripts/bundle.js)
const html = fs.readFileSync(path.join(ROOT, "private", "cruscotto.html"), "utf8");

/* Una finestra JSDOM col payload vero pesa centinaia di MB e i blocchi ne aprono nove: sul Pi
   (heap di 2 GB) il test moriva per memoria. I blocchi sono in sequenza e ognuno usa la sua, quindi
   aprendone una nuova si chiude la precedente. */
let _ultima = null;
function apri(D) {
  if (_ultima) { _ultima.__chiusa = true; try { _ultima.close(); } catch (e) { /* gia' chiusa */ } _ultima = null; }
  if (global.gc) global.gc();   // con `node --expose-gc`: la finestra chiusa si libera prima della prossima
  const dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ""),
    { runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  w.HTMLCanvasElement.prototype.getContext = () => ({
    scale() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {},
    fillText() {}, createLinearGradient: () => ({ addColorStop() {} }), fillRect() {},
    closePath() {}, save() {}, restore() {}, translate() {}, rotate() {},
    measureText: () => ({ width: 10 }), setLineDash() {},
  });
  /* JSDOM non ha fetch: le schede che parlano con le API cadevano a meta' disegno. Un 404 pulito
     le fa mostrare lo stato vuoto, come senza rete. */
  /* La risposta arriva quando il test cede il controllo: se nel frattempo apri() ha chiuso questa
     finestra, il callback dell'app troverebbe `document` sparito e butterebbe giu' il processo.
     Su una finestra chiusa la promessa resta pendente: nessuno la aspetta piu'. */
  w.fetch = () => new Promise(res => setTimeout(() => {
    if (w.__chiusa) return;
    res({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }), text: () => Promise.resolve("") });
  }, 0));
  w.eval("var DATA=" + JSON.stringify(D) + ";");
  w.eval(bundle);
  _ultima = w;
  return w;
}
const testo = w => w.document.body.textContent.replace(/\s+/g, " ");
const sezione = w => {
  const s = w.document.querySelector("section.on");
  return s ? s.textContent.replace(/\s+/g, " ") : "";
};
/** clicca una scheda per nome visibile */
function tab(w, lab) {
  const b = [...w.document.querySelectorAll("#nav button:not([disabled])")]
    .find(x => (x.firstChild ? x.firstChild.textContent : x.textContent).trim() === lab);   // senza l'etichetta «in lavorazione»
  if (!b) throw new Error("scheda non trovata: " + lab);
  b.click();
  return b;
}
/** scrive l'intervallo e applica */
function scegli(w, from, to) {
  w.document.getElementById("d-da").value = from;
  w.document.getElementById("d-a").value = to;
  w.document.getElementById("d-go").click();
}
const eur = n => n.toLocaleString("it-IT", { minimumFractionDigits: 0, maximumFractionDigits: 0 });

(async () => {
  const u = (process.env.DATABASE_URL_UNPOOLED || "").replace(/^["']|["']$/g, "");
  if (!u) { console.error("errore: DATABASE_URL_UNPOOLED e' vuota. Prima: set -a && . ./.env.local && set +a"); process.exit(1); }
  const c = new Client({ connectionString: u, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const r = await c.query("SELECT gz FROM payload_cache WHERE finestra='9m'");
  await c.end();
  const base = JSON.parse(zlib.gunzipSync(r.rows[0].gz));

  let bad = 0;
  const ok = m => console.log("ok   " + m);
  const ko = m => { bad = 1; console.log("FAIL " + m); };

  /* ============================================================ 1. fuso orario */
  {
    const w = apri(base);
    const M = w.MEDUZA;
    const ultimo = base.meta.periodo.a;
    // L'ancora e' l'ultimo giorno di dati: `range(0).to` DEVE essere quel giorno.
    const rg = M.range(0);
    rg.to === ultimo
      ? ok("range(0).to = ultimo giorno di dati (" + ultimo + "): nessuno slittamento di fuso")
      : ko("range(0).to = " + rg.to + " ma l'ultimo giorno di dati e' " + ultimo
           + " \u2192 toISOString() sta convertendo in UTC e perde un giorno");
    // isoD non deve mai slittare, nemmeno d'inverno (UTC+1) o d'estate (UTC+2)
    const prove = ["2026-01-05", "2026-07-05", "2026-03-29", "2026-10-25"];
    const slitta = prove.filter(d => M.isoD(M.dparse(d)) !== d);
    slitta.length === 0
      ? ok("isoD() stabile su cambio ora legale (" + prove.join(", ") + ")")
      : ko("isoD() slitta su: " + slitta.join(", "));
  }

  /* ================================================ 2. l'intervallo cambia i numeri */
  {
    const w = apri(base);
    const M = w.MEDUZA;
    tab(w, "Acquisti");
    const prima = sezione(w);

    // intervallo stretto e VERIFICABILE a mano sul payload
    const from = "2026-03-01", to = "2026-03-31";
    scegli(w, from, to);
    const dopo = sezione(w);

    prima !== dopo
      ? ok("Acquisti: scegliere 2026-03-01 \u2192 2026-03-31 cambia il contenuto della sezione")
      : ko("Acquisti: il contenuto NON cambia \u2192 il selettore e' decorativo");

    // il totale a schermo deve coincidere con l'aggregato calcolato indipendentemente
    const atteso = base.acquisti
      .filter(f => f.data >= from && f.data <= to)
      .reduce((s, f) => s + f.totale, 0);
    const rg = M.range(0);
    (rg.from === from && rg.to === to)
      ? ok("range(0) = intervallo scelto esatto (" + rg.from + " \u2192 " + rg.to + ", " + rg.gg + " gg)")
      : ko("range(0) = " + rg.from + " \u2192 " + rg.to + ", atteso " + from + " \u2192 " + to);

    const daModulo = M.acquistiIn(rg).reduce((s, f) => s + f.totale, 0);
    Math.abs(daModulo - atteso) < 0.01
      ? ok("acquistiIn(range) = somma indipendente sul payload (" + eur(atteso) + " \u20ac)")
      : ko("acquistiIn(range) = " + eur(daModulo) + " ma la somma diretta e' " + eur(atteso));

    // la cifra deve comparire DAVVERO a schermo, non solo essere calcolata giusta
    dopo.includes(eur(atteso))
      ? ok("il totale del periodo scelto (" + eur(atteso) + " \u20ac) e' a schermo")
      : ko("il totale " + eur(atteso) + " \u20ac non compare nella sezione");
  }

  /* ============================== 3. IL SELETTORE VALE IN TUTTE LE SEZIONI (richiesta) */
  {
    const w = apri(base);
    /* solo le schede vere (data-t): «Non attive (N)» e' il bottone che apre l'elenco delle spente */
    const schede = [...w.document.querySelectorAll("#nav button[data-t]:not([disabled])")]
      .map(b => (b.firstChild ? b.firstChild.textContent : b.textContent).trim());   // senza «in lavorazione»
    /* Queste schede prendono i dati dalle API (/api/fatture, /api/foodcost, tracciabilita'...), che il
     * test non ha: con un 404 mostrano lo stato vuoto, identico in ogni periodo. Che seguano il
     * periodo lo provano i loro check (check_fatture, check_foodcost, check_tracciabilita...). */
    const DA_API = ["Fatture", "Food cost", "HACCP", "Promemoria"];
    const senzaCal = [], sorde = [];
    for (const s of schede) {
      tab(w, s);
      // a. il selettore e' VISIBILE su questa scheda?
      const box = w.document.getElementById("perbox");
      const cal = w.document.getElementById("cal");
      const vis = box && box.style.display !== "none" && cal;
      if (!vis) { senzaCal.push(s); continue; }
      if (DA_API.includes(s)) continue;
      // b. cambiando intervallo, la scheda reagisce?
      w.MEDUZA.setCustom(null); w.MEDUZA_RENDER();
      const a1 = sezione(w);
      scegli(w, "2026-02-01", "2026-02-28");
      const a2 = sezione(w);
      scegli(w, "2026-06-01", "2026-08-31");
      const a3 = sezione(w);
      if (a1 === a2 && a2 === a3) sorde.push(s);
    }
    senzaCal.length === 0
      ? ok("tendina calendario presente in TUTTE le " + schede.length + " sezioni attive (" + schede.join(", ") + ")")
      : ko("sezioni senza tendina: " + senzaCal.join(", "));
    sorde.length === 0
      ? ok("tutte le " + (schede.length - DA_API.filter(x => schede.includes(x)).length) + " sezioni con dati nel payload cambiano contenuto al cambio d'intervallo"
          + " (" + DA_API.filter(x => schede.includes(x)).join(", ") + ": dati da API, coperte dai loro check)")
      : ko("sezioni SORDE al selettore (mostrano gli stessi numeri): " + sorde.join(", "));
    w.close();   // libera la finestra: ogni JSDOM col payload vero pesa centinaia di MB

    /* Le 9 viste spente per mancanza di POS non sono coperte dal giro qui sopra: sono
     * bottoni disabilitati. Il selettore le raggiungera' il giorno che si accendono, e
     * quel giorno non deve essere una sorpresa — quindi si prova ora, accendendole tutte
     * su una copia del payload. Meglio scoprire adesso quale vista ignora il periodo. */
    /* Copia leggera (solo `meta.viste_spente` cambia) e solo le schede che il giro
     * precedente non ha visto: ripetere le altre raddoppiava il lavoro e, col payload vero, la
     * memoria sul Pi (heap di 2 GB) non bastava. */
    const D2 = Object.assign({}, base, { meta: Object.assign({}, base.meta, { viste_spente: {} }) });
    const w2 = apri(D2);
    const tutte = [...w2.document.querySelectorAll("#nav button[data-t]:not([disabled])")]
      .map(b => (b.firstChild ? b.firstChild.textContent : b.textContent).trim());   // senza «in lavorazione»
    const sorde2 = [];
    for (const s of tutte) {
      if (DA_API.includes(s) || schede.includes(s)) continue;   // gia' provate sopra, o dati da API
      tab(w2, s);
      w2.MEDUZA.setCustom(null); w2.MEDUZA_RENDER();
      const b1 = sezione(w2);
      scegli(w2, "2026-02-01", "2026-02-28");
      const b2 = sezione(w2);
      scegli(w2, "2026-06-01", "2026-08-31");
      const b3 = sezione(w2);
      if (b1 === b2 && b2 === b3) sorde2.push(s);
    }
    sorde2.length === 0
      ? ok("le " + tutte.filter(s => !DA_API.includes(s) && !schede.includes(s)).length + " viste spente per il POS, accese per la prova, reagiscono al periodo")
      : ko("viste che ignorano il periodo scelto: " + sorde2.join(", "));
    w2.close();
  }

  /* ===================================== 4. il Cruscotto segue l'ancora, non END
   * Con i dati reali il Cruscotto e' SPENTO (manca il POS: i quadranti confrontano ricavi
   * e margine). Ma il codice c'e' e il giorno che il POS arriva deve essere gia' corretto,
   * quindi la prova non si salta: si accende la vista su una copia del payload. Un test che
   * non gira perche' la vista e' spenta e' un test che non esiste. */
  {
    const vs = Object.assign({}, base.meta.viste_spente); delete vs.cockpit;
    const D = Object.assign({}, base, { meta: Object.assign({}, base.meta, { viste_spente: vs }) });
    const w = apri(D);
    tab(w, "Cruscotto");
    const prima = sezione(w);
    scegli(w, "2026-01-01", "2026-03-31");
    const dopo = sezione(w);
    prima !== dopo
      ? ok("Cruscotto (riacceso per la prova): i quadranti seguono la data 'a' scelta, non END")
      : ko("Cruscotto: quadranti immobili al cambio d'intervallo \u2192 sarebbe letto come un guasto, e giustamente");
    // il quadrante Giorno DICHIARA una data a schermo: deve essere quella scelta, non l'ultima del DB
    /31 mar/i.test(dopo)
      ? ok("Cruscotto: il quadrante Giorno dichiara '31 mar', cioe' il giorno che sta davvero misurando")
      : ko("Cruscotto: il quadrante Giorno non dichiara 31 mar \u2192 dichiara con precisione un giorno che non misura");
    // e non deve piu' comparire l'ultimo giorno del database
    !new RegExp(base.meta.periodo.a.slice(8, 10) + " set").test(dopo)
      ? ok("Cruscotto: l'ultimo giorno del database non compare piu' (ancora spostata davvero)")
      : ko("Cruscotto: compare ancora l'ultimo giorno del database \u2192 win() e' rimasto agganciato a END");
  }

  /* ============================================ 5. validazione e casi limite */
  {
    const w = apri(base);
    const M = w.MEDUZA;
    // date invertite: si raddrizzano, non si rifiutano
    M.setCustom({ from: "2026-05-31", to: "2026-05-01" });
    const inv = M.getCustom();
    (inv && inv.from === "2026-05-01" && inv.to === "2026-05-31")
      ? ok("date invertite (31/05 \u2192 01/05): raddrizzate, non rifiutate")
      : ko("date invertite non gestite: " + JSON.stringify(inv));

    // fuori dai dati: si stringe al disponibile e lo si DICHIARA
    const msg = M.setCustom({ from: "1999-01-01", to: "2030-12-31" });
    const cl = M.getCustom();
    (cl && cl.from === base.meta.periodo.da && cl.to === base.meta.periodo.a && msg)
      ? ok("intervallo fuori dai dati: ristretto al disponibile e dichiarato a schermo")
      : ko("intervallo fuori dai dati mal gestito: " + JSON.stringify(cl) + " msg=" + msg);

    // completamente fuori: messaggio d'errore, nessun periodo finto
    const err = M.setCustom({ from: "1990-01-01", to: "1990-12-31" });
    err && /fuori dai dati/.test(err)
      ? ok("intervallo interamente fuori dai dati: errore dichiarato, nessun totale finto")
      : ko("intervallo 1990 accettato o non dichiarato: " + err);

    // date incomplete: non si applica nulla
    M.setCustom(null);
    const inc = M.setCustom({ from: "2026-01-01", to: "" });
    inc && !M.getCustom()
      ? ok("data mancante: rifiutata, si resta sui preset")
      : ko("data incompleta accettata");

    // un solo giorno: gg = 1, non 0
    M.setCustom({ from: "2026-04-10", to: "2026-04-10" });
    M.getCustom().gg === 1
      ? ok("intervallo di un solo giorno: gg = 1 (nessun off-by-one)")
      : ko("un solo giorno: gg = " + M.getCustom().gg + ", atteso 1");
  }

  /* ============================== 6. ritorno ai preset e coerenza dei bottoni */
  {
    const w = apri(base);
    tab(w, "Acquisti");
    const preset = sezione(w);
    scegli(w, "2026-02-01", "2026-02-10");
    // con un intervallo attivo i preset NON devono restare accesi
    const accesi = [...w.document.querySelectorAll("#per button.on")].length;
    accesi === 0
      ? ok("intervallo attivo: nessun preset resta illuminato (nessuna doppia verita' a schermo)")
      : ko(accesi + " preset ancora accesi mentre comanda il calendario");
    const nota = w.document.getElementById("pernota").textContent;
    /* La nota si legge in gg/mm/aaaa, non in ISO: le date VISIBILI passano da `M.dIT()`.
       L'asserzione controlla la forma italiana in modo esplicito, cosi' un ritorno
       all'ISO a schermo fa fallire questo test invece di passare inosservato. */
    /01\/02\/2026/.test(nota) && /10\/02\/2026/.test(nota)
      ? ok("intervallo scelto dichiarato sotto il selettore, in gg/mm/aaaa")
      : ko("l'intervallo attivo non e' dichiarato a schermo in gg/mm/aaaa: '" + nota + "'");
    !/2026-02-01/.test(nota)
      ? ok("la nota non mostra date ISO al cliente")
      : ko("date ISO ancora a schermo nella nota del periodo: '" + nota + "'");
    // la X torna ai preset e ai numeri di prima
    w.document.getElementById("d-clr").click();
    sezione(w) === preset
      ? ok("\u2715 riporta esattamente ai numeri del preset (nessuno stato residuo)")
      : ko("\u2715 non ripristina lo stato iniziale");
  }

  /* ============================================ 7. Alert: leggibilita' e integrita' */
  {
    const w = apri(base);
    tab(w, "Alert prezzi");
    const t = sezione(w);
    const A = base.alert_prezzi || [];
    const alti = A.filter(x => x.severita === "alta");

    // D-128: «Tutte le variazioni di prezzo» si rifa' sul periodo scelto (D-100: nessuna soglia). Aperta,
    // conta le serie attive cambiate nel periodo: almeno una, mai piu' di quelle del notturno
    const nAtt = A.filter(x => x.attivo !== false).length;
    const sz = w.document.getElementById("al-var");
    if (sz && sz._carica) sz._carica();
    const sv = w.document.querySelector("#al-var .sez-m");
    const nP = sv ? +sv.textContent.replace(/\D/g, "") : NaN;
    sv && / nel periodo$/.test(sv.textContent) && nP > 0 && nP <= nAtt
      ? ok("Alert: «Tutte le variazioni di prezzo» nel periodo: " + nP + " serie su " + nAtt + " attive")
      : ko("Alert: «Tutte le variazioni di prezzo» dice " + (sv ? sv.textContent : "niente") + ", attese fra 1 e " + nAtt);
    !/Da verificare col fornitore/.test(t)
      ? ok("Alert: nessun blocco «Da verificare» (D-100: nessun limite del 150%)")
      : ko("Alert: c'e' ancora il blocco «Da verificare»");

    // la lista d'azione esiste e mostra la barra proporzionale. «Tutte le variazioni» si carica
    // all'apertura (11/10): la si apre, come chi la legge
    const svD = w.document.getElementById("al-var");
    if (svD) { svD.open = true; await new Promise(f => setTimeout(f, 50)); }
    /* D-116: l'elenco con le barre proporzionali non c'e' piu'; l'impatto sta in euro nella tabella
       delle variazioni, ordinabile. Si chiede che la colonna ci sia e porti importi veri. */
    const impatti = [...w.document.querySelectorAll("#al-var tbody td")].filter(td => /Impatto/i.test(td.getAttribute("data-lab") || "")
      && /\d/.test(td.textContent)).length;
    impatti > 0
      ? ok("Alert: colonna d'impatto in euro presente nelle variazioni (" + impatti + " celle)")
      : ko("Alert: nessuna cella d'impatto in euro nelle variazioni di prezzo");

    // metodo e limiti sono richiudibili, non piu' in mezzo ai dati
    const det = w.document.querySelectorAll("#s-alert details").length;
    det >= 2
      ? ok("Alert: metodo/limiti/elenco completo in " + det + " blocchi richiudibili, non prima dei numeri")
      : ko("Alert: " + det + " blocchi richiudibili, attesi \u22652");

    // il KPI in euro deve essere il costo dei rialzi calcolato indipendentemente
    const costo = A.filter(x => x.attivo !== false && x.scostamento_pct > 0)
      .reduce((s, x) => s + (x.impatto_euro || 0), 0);
    t.includes(eur(costo))
      ? ok("Alert: 'Costo dei rialzi' a schermo = " + eur(costo) + " \u20ac (somma indipendente)")
      : ko("Alert: costo dei rialzi non trovato a schermo (atteso " + eur(costo) + " \u20ac)");

    // il conteggio "da chiamare" non deve gonfiarsi coi sospetti
    t.includes(String(alti.length))
      ? ok("Alert: " + alti.length + " a severita' alta dichiarati ('da chiamare')")
      : ko("Alert: conteggio severita' alta non a schermo");

    // Alert usa il periodo del NOTTURNO: se il selettore dice altro, va DICHIARATO
    scegli(w, "2026-05-01", "2026-05-31");
    const t2 = sezione(w);
    /non si applica a questa sezione/.test(t2)
      ? ok("Alert: dichiara che le serie di prezzo non seguono il periodo scelto (invece di mentire in silenzio)")
      : ko("Alert: periodo scelto diverso dalle serie ma nessun avviso \u2192 il cliente porta al fornitore numeri di un altro periodo");
  }

  /* ============ 7b. le viste a finestra propria lo DICHIARANO, non fingono di filtrare
   * magazzino (45 gg), food cost (60 gg) e confronto A/B (due finestre) non leggono il
   * selettore: e' corretto, la loro finestra e' decisa a monte. Il difetto sarebbe lasciare
   * la tendina li' muta, perche' allora "sembra" filtrare. Questa e' la prova che ognuna
   * dice a schermo che il periodo scelto non la riguarda: senza, tornerebbero "sorde"
   * senza che nessuno lo noti. */
  {
    const D3 = Object.assign({}, base, { meta: Object.assign({}, base.meta, { viste_spente: {} }) });
    const w = apri(D3);
    const mute = [];
    /* Il Food cost non c'e' piu': dal 12/10 (D-118, D-149) segue il periodo in alto («Rincari nel periodo») */
    for (const s of ["Magazzino", "Confronto A/B", "Alert prezzi"]) {
      tab(w, s);
      scegli(w, "2026-05-01", "2026-05-31");
      if (!/non si applica a questa sezione/.test(sezione(w))) mute.push(s);
    }
    mute.length === 0
      ? ok("le 3 viste a finestra propria dichiarano che il periodo scelto non le riguarda")
      : ko("viste che ignorano il periodo IN SILENZIO (sembrano filtrare e non filtrano): " + mute.join(", "));
  }

  /* ==================================== 8. nessuna regressione sui totali complessivi */
  {
    const w = apri(base);
    const M = w.MEDUZA;
    M.setPer("all");
    const rg = M.range(0);
    const tuttoAtteso = base.acquisti.reduce((s, f) => s + f.totale, 0);
    const tuttoAvuto = M.acquistiIn(rg).reduce((s, f) => s + f.totale, 0);
    Math.abs(tuttoAvuto - tuttoAtteso) < 0.01
      ? ok("preset 'Tutto': " + eur(tuttoAtteso) + " \u20ac, identico alla somma di tutte le fatture")
      : ko("preset 'Tutto': " + eur(tuttoAvuto) + " \u20ac contro " + eur(tuttoAtteso) + " \u20ac");
    const nRighe = M.righeIn(rg).length;
    nRighe === base.acquisti.reduce((s, f) => s + (f.righe || []).length, 0)
      ? ok("preset 'Tutto': " + nRighe + " righe, nessuna persa dalla ricerca binaria")
      : ko("preset 'Tutto': " + nRighe + " righe contro "
           + base.acquisti.reduce((s, f) => s + (f.righe || []).length, 0));
  }

  console.log(bad ? "\nPERIODO KO" : "\nPERIODO OK");
  process.exit(bad);
})().catch(e => { console.error("errore: " + e.stack); process.exit(1); });
