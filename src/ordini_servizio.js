/* MEDUZA — ORDINI DI SERVIZIO (D-243): i menù delle feste contrattualizzate, letti dalla cucina.
 * Nessuna dipendenza, nessun DOM: gira nel browser (window.MEDUZA_SERVIZIO), nel server (api/_rotte/ordini_servizio.js) e nei test. Un posto solo per le
 * regole, cosi' la pagina, l'API e i conti non divergono.
 *
 * COSA E' UN ORDINE DI SERVIZIO. Una festa gia' contrattualizzata: data, occasione, cliente, quante persone ha firmato (`ospiti_contratto`), quante ne
 * partecipano (`ospiti`), il menu scelto e una nota per la cucina. Il menu e' una lista di righe {sez, nome, distinta, q}: `distinta` collega la riga a una
 * distinta del Food cost (da li' nasce la lista della spesa), `q` e' la quantita' A PERSONA nell'unita' della ricetta (1 = una porzione a testa). Una riga
 * senza distinta e' libera: la cucina la legge, ma non entra nella lista della spesa.
 *
 * I SOLDI (solo livello 1, lo impone il server). `prezzo_persona` e' il costo a persona del contratto.
 *   persone fatturate = il maggiore fra quelle contrattualizzate e quelle che partecipano  (il contratto e' un MINIMO: meno persone non abbassano il conto)
 *   extra             = partecipanti oltre il contratto (mai negativo)
 *   totale            = prezzo a persona × persone fatturate = prezzo × contratto + prezzo × extra
 * Questa e' una lettura del testo di Walter («se ci sono extra rispetto a quello contrattualizzato ed il relativo totale»): se i contratti di Meduza
 * prevedono altro (meno persone = meno incasso, un prezzo diverso per gli extra), si cambia qui e solo qui.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MEDUZA_SERVIZIO = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const STATI = ["confermata", "svolta", "annullata"];
  const NOME_STATO = { confermata: "Confermata", svolta: "Svolta", annullata: "Annullata" };
  /* le sezioni di un menu, per la tendina: il resto si scrive */
  const SEZIONI = ["Antipasti", "Primi", "Secondi", "Contorni", "Dolci", "Bevande", "Altro"];
  const UM_MENU = ["PORZ", "KG", "LT", "PZ"];
  const MAX_OSPITI = 5000, MAX_RIGHE_MENU = 80, MAX_PREZZO = 100000, MAX_RIGHE_SPESA = 300;

  const r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
  const r3 = v => Math.round((v + Number.EPSILON) * 1000) / 1000;
  const CTRL = /[\u0000-\u001f\u007f]/;
  const CTRL_NOTA = /[\u0000-\u0008\u000b-\u001f\u007f]/;       // l'a capo si', il resto no

  function dataOk(s) {
    if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10), t = new Date(Date.UTC(y, m - 1, d));
    return y >= 2000 && y <= 2100 && t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  }
  const pulito = s => String(s).trim().replace(/\s+/g, " ");
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const TELEFONO = /^[0-9+()\-./ ]{5,40}$/;

  const TIPI_MENU = [["terra", "Terra"], ["mare", "Mare"], ["baby", "Baby"]];
  // Alpha non è un modello: questa chiave serve soltanto per le feste già compilate.
  const ALPHA_STORICO = ["alpha", "Alpha"], TIPI_MENU_NOTI = [...TIPI_MENU, ALPHA_STORICO];
  const ALLESTIMENTO = [["fiori", "Fiori"], ["runner", "Runner"], ["runner_rete", "Runner di rete"]];
  const SERVIZI = [["siae", "Permesso SIAE"], ["dj", "Prestazione musicale DJ"], ["video", "Videoproiezione"], ["torta", "Torta scenica"], ["cocktail", "Cocktail"], ["open_bar", "Open bar"]];
  const RISERVATI = [["dj", "DJ"], ["cocktail", "Cocktail"]];
  const doc = x => x && typeof x === "object" && !Array.isArray(x) ? x : {};
  const MAX_MENU_PERSONALIZZATI = 12;
  const menuPersonalizzato = k => typeof k === "string" && /^extra-[a-f0-9]{12}$/.test(k);
  const TIPI_MENU_RIMOVIBILI = [...TIPI_MENU_NOTI.map(([k]) => k), "comune"];
  const menuRimosso = (sala, k) => Array.isArray(sala?.menu_rimossi) && sala.menu_rimossi.includes(k);
  const normalizzaNomeMenu = v => typeof v === "string" && !CTRL.test(v) && v.length <= 80 ? pulito(v) : "";
  const chiaveNomeMenu = v => v.toLocaleLowerCase("it");
  const alphaInUso = (sala, menu = []) => !menuRimosso(sala, "alpha") && !!(normalizzaNomeMenu(sala?.nomi_menu?.alpha)
    || sala?.coperti?.alpha > 0 || sala?.prezzi?.alpha > 0 || menu?.some(r => r.tipo === "alpha"));
  function tipiMenu(sala, menu, mantieniAlpha = false) {
    return (alphaInUso(sala, menu) || (mantieniAlpha && !menuRimosso(sala, "alpha")) ? TIPI_MENU_NOTI : TIPI_MENU)
      .filter(([k]) => !menuRimosso(sala, k)).concat(Object.entries(doc(sala?.nomi_menu))
      .filter(([k]) => menuPersonalizzato(k))
      .map(([k, v]) => [k, normalizzaNomeMenu(v) || "Menù personalizzato"])
      .sort((a, b) => a[1].localeCompare(b[1], "it")));
  }
  const nomiMenuRiservati = (alpha = false) => [...(alpha ? TIPI_MENU_NOTI : TIPI_MENU).map(([, l]) => l), "Menù unico", "Menu unico", "Portate per tutti", "Tutti i coperti"];
  /* I dati riservati di una festa sono di DUE tipi (D-309). I CONTATTI (festeggiato, referenti) li vede e li scrive chi ha «Ordini di servizio — contatti del cliente»,
     di partenza anche il livello 2; i SOLDI (acconto, costi DJ e cocktail, costo a persona dei menù) restano del solo livello 1. */
  const RISERVATI_CONTATTI = ["festeggiato", "festeggiato_telefono", "festeggiato_email", "referenti"];
  const datiSala = (s, economia, contatti = economia, vedeAllestimento = economia) => {
    const { tavoli, coperti, nomi_menu, menu_rimossi, prezzi, allestimento, servizi, campi, riservati } = doc(s), r = doc(riservati), parte = {};
    for (const k of Object.keys(r)) if (RISERVATI_CONTATTI.includes(k) ? contatti : economia) parte[k] = r[k];
    return { tavoli: tavoli ?? null, coperti: coperti ?? null, ...(nomi_menu ? { nomi_menu } : {}), ...(Array.isArray(menu_rimossi) ? { menu_rimossi } : {}),
      ...(vedeAllestimento ? { allestimento: allestimento || {}, servizi: servizi || {}, campi: campi || [] } : {}),
      ...(economia ? { prezzi: prezzi ?? null } : {}), ...(economia || contatti ? { riservati: parte } : {}) };
  };
  const copertiPer = (o, tipo) => tipo ? (Object.hasOwn(doc(o.sala?.coperti), tipo) ? o.sala.coperti[tipo] ?? 0 : 0) : o.ospiti;
  const nomeSceltoMenu = (o, tipo) => {
    const nomi = doc(o?.sala?.nomi_menu);
    return tipo && Object.hasOwn(nomi, tipo) ? nomi[tipo] || "" : "";
  };
  const firmaMenu = o => JSON.stringify((o.menu || []).filter(r => r.distinta).map(r => {
    const nome = nomeSceltoMenu(o, r.tipo);
    return [r.distinta, r.q, r.um, r.tipo || "", copertiPer(o, r.tipo), r.pax || null, ...(nome ? [nome] : [])];
  }));

  function validaSala(raw, ospiti, acconto, economia, contatti, menu, alphaConPrezzo, allestimento) {
    const s = doc(raw), out = datiSala(null, economia, contatti, allestimento);
    const testo = (v, max, nome, multilinea = false) => {
      if (v == null || v === "") return "";
      if (typeof v !== "string" || v.length > max || (multilinea ? CTRL_NOTA : CTRL).test(v)) throw new Error(nome + ": testo non valido (max " + max + " caratteri)");
      return multilinea ? v.trim() : pulito(v);
    };
    const intero = (n, nome) => {
      if (!Number.isInteger(n) || n < 0 || n > MAX_OSPITI) throw new Error(nome + ": un intero da 0 a " + MAX_OSPITI);
      return n;
    };
    try {
      if (s.tavoli != null) out.tavoli = intero(s.tavoli, "Tavoli");
      if (Object.hasOwn(s, "menu_rimossi")) {
        if (!Array.isArray(s.menu_rimossi) || s.menu_rimossi.length > TIPI_MENU_RIMOVIBILI.length || s.menu_rimossi.some(k => !TIPI_MENU_RIMOVIBILI.includes(k)))
          throw new Error("Elenco dei menù rimossi non valido.");
        out.menu_rimossi = TIPI_MENU_RIMOVIBILI.filter(k => s.menu_rimossi.includes(k));
      }
      if (Object.hasOwn(s, "nomi_menu")) {
        const nomi = doc(s.nomi_menu), altri = Object.entries(nomi).filter(([k]) => !TIPI_MENU_NOTI.some(([id]) => id === k));
        if (altri.length > MAX_MENU_PERSONALIZZATI) throw new Error("Al massimo " + MAX_MENU_PERSONALIZZATI + " menù personalizzati per festa.");
        out.nomi_menu = Object.fromEntries(TIPI_MENU_NOTI.filter(([k]) => !menuRimosso(out, k)).map(([k, l]) => [k, testo(nomi[k], 80, "Nome menù " + l)]).filter(([, v]) => v));
        const alpha = alphaInUso({ ...out, coperti: s.coperti, prezzi: economia ? s.prezzi : null }, menu)
          || (alphaConPrezzo && !menuRimosso(out, "alpha"));
        const usati = new Set([...nomiMenuRiservati(alpha), ...Object.values(out.nomi_menu)].map(chiaveNomeMenu));
        for (const [k, v] of altri) {
          const nome = normalizzaNomeMenu(v), chiave = chiaveNomeMenu(nome);
          if (!menuPersonalizzato(k) || !nome) throw new Error("Ogni menù personalizzato richiede un nome valido (max 80 caratteri).");
          if (usati.has(chiave)) throw new Error("Il nome del menù «" + nome + "» è già in uso.");
          usati.add(chiave); out.nomi_menu[k] = nome;
        }
      }
      const tipi = tipiMenu({ ...out, coperti: s.coperti, prezzi: economia ? s.prezzi : null }, menu, alphaConPrezzo);
      if (s.coperti != null) {
        const cp = doc(s.coperti);
        // Gli editor precedenti potevano salvare Alpha a zero anche quando non era usato.
        if (Object.keys(cp).some(k => !tipi.some(([id]) => id === k) && !(k === "alpha" && cp[k] === 0 && !menuRimosso(out, k))))
          throw new Error("I coperti fanno riferimento a un menù non presente.");
        out.coperti = Object.fromEntries(tipi.filter(([k]) => (k !== "alpha" && !menuPersonalizzato(k)) || Object.hasOwn(cp, k)).map(([k, lab]) => [k, intero(cp[k] ?? 0, "Coperti " + lab)]));
        if (Object.values(out.coperti).reduce((a, b) => a + b, 0) !== ospiti) throw new Error("I coperti dei menù devono essere " + ospiti + " in tutto.");
      }
      /* il costo a persona di ciascun menù: dei soldi, quindi del solo livello 1 */
      if (economia && s.prezzi != null) {
        const pz = doc(s.prezzi), prezzi = {};
        for (const [k, lab] of tipi.filter(([k]) => (k !== "alpha" && !menuPersonalizzato(k)) || Object.hasOwn(pz, k))) {
          const v = pz[k];
          if (v == null || v === "") { prezzi[k] = null; continue; }
          if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v > MAX_PREZZO) throw new Error("Costo a persona del menù " + lab + ": un importo maggiore di zero.");
          prezzi[k] = r2(v);
        }
        if (Object.values(prezzi).some(v => v != null)) {
          if (!out.coperti) throw new Error("Scrivi quante persone mangiano ogni menù prima del loro costo a persona.");
          out.prezzi = prezzi;
        }
      }
      if (allestimento) {
        for (const [k, lab] of ALLESTIMENTO) out.allestimento[k] = testo(doc(s.allestimento)[k], 400, lab, true);
        for (const [k, lab] of SERVIZI) {
          const a = doc(doc(s.servizi)[k]);
          out.servizi[k] = { attivo: a.attivo === true, nota: a.attivo === true ? testo(a.nota, 400, lab, true) : "" };
        }
        if (s.campi != null && (!Array.isArray(s.campi) || s.campi.length > 24)) throw new Error("Al massimo 24 campi personalizzati per festa.");
        out.campi = (s.campi || []).map((r, i) => {
          const nome = testo(doc(r).titolo, 80, "Titolo del campo " + (i + 1));
          if (!nome || !["flag", "nota"].includes(r.tipo)) throw new Error("Completa titolo e tipo del campo personalizzato " + (i + 1) + ".");
          return { titolo: nome, tipo: r.tipo, attivo: r.tipo === "flag" && r.attivo === true, nota: r.tipo === "nota" || r.attivo === true ? testo(r.nota, 600, nome, true) : "" };
        });
      }
      if (contatti || economia) {
        const p = doc(s.riservati), r = out.riservati;
        if (contatti) {
        r.festeggiato = testo(p.festeggiato, 160, "Festeggiato");
        r.festeggiato_telefono = testo(p.festeggiato_telefono, 40, "Telefono del festeggiato");
        r.festeggiato_email = testo(p.festeggiato_email, 120, "E-mail del festeggiato");
        if (r.festeggiato_telefono && !TELEFONO.test(r.festeggiato_telefono)) throw new Error("Telefono del festeggiato non valido.");
        if (r.festeggiato_email && !EMAIL.test(r.festeggiato_email)) throw new Error("E-mail del festeggiato non valida.");
        if (p.referenti != null && (!Array.isArray(p.referenti) || p.referenti.length > 8)) throw new Error("Al massimo 8 referenti per festa.");
        r.referenti = (p.referenti || []).map(a => {
          const x = doc(a), tel = testo(x.telefono, 40, "Telefono referente"), email = testo(x.email, 120, "E-mail referente");
          if (tel && !TELEFONO.test(tel)) throw new Error("Telefono referente non valido.");
          if (email && !EMAIL.test(email)) throw new Error("E-mail referente non valida.");
          const nome = testo(x.nome, 160, "Nome referente");
          if (!nome) throw new Error("Scrivi il nome di ogni genitore o referente.");
          return { nome, ruolo: testo(x.ruolo, 60, "Ruolo referente"), telefono: tel, email, indirizzo: testo(x.indirizzo, 200, "Indirizzo referente") };
        });
        }
        if (economia) {
        r.acconto_data = acconto ? testo(p.acconto_data, 10, "Data acconto") : "";
        if (r.acconto_data && !dataOk(r.acconto_data)) throw new Error("Data acconto non valida.");
        r.acconto_modalita = acconto ? testo(p.acconto_modalita, 60, "Modalità acconto") : "";
        for (const [k, lab] of RISERVATI) {
          const x = doc(p[k]);
          if (x.costo != null && (typeof x.costo !== "number" || !Number.isFinite(x.costo) || x.costo < 0 || x.costo > MAX_PREZZO)) throw new Error("Costo " + lab + " non valido.");
          r[k] = { costo: x.costo == null ? null : r2(x.costo), modalita: testo(x.modalita, 60, "Pagamento " + lab) };
        }
        }
      }
      return { sala: out };
    } catch (e) { return { errore: e.message }; }
  }

  /** Un ordine di servizio ripulito, o { errore }. `opz.prezzo` = chi scrive puo' decidere il prezzo (livello 1): senza, `prezzo_persona` non entra mai. */
  function valida(x, opz) {
    const e = m => ({ errore: m });
    if (!x || typeof x !== "object") return e("ordine non valido");
    if (!dataOk(x.data)) return e("data: scrivila come gg/mm/aaaa (una data che esiste)");
    if (typeof x.titolo !== "string" || !pulito(x.titolo)) return e("scrivi l'occasione (es. «Compleanno 18 anni»)");
    const titolo = pulito(x.titolo);
    if (titolo.length > 160 || CTRL.test(titolo)) return e("occasione: al massimo 160 caratteri");
    let cliente = null;
    if (x.cliente != null && String(x.cliente).trim() !== "") {
      cliente = pulito(x.cliente);
      if (cliente.length > 160 || CTRL.test(cliente)) return e("cliente: al massimo 160 caratteri");
    }
    /* l'anagrafica del cliente (D-274): solo il livello 1 la scrive, come il prezzo; senza `opz.prezzo` non entra mai */
    const anag = {};
    if (opz && (opz.prezzo || opz.cliente)) {
      const T = (k, max, lab) => {
        if (x[k] == null || String(x[k]).trim() === "") return null;
        const v = pulito(x[k]);
        if (v.length > max || CTRL.test(v)) return { errore: lab + ": al massimo " + max + " caratteri" };
        return v;
      };
      for (const [k, max, lab] of [["cliente_email", 120, "e-mail del cliente"], ["cliente_telefono", 40, "telefono del cliente"], ["cliente_indirizzo", 200, "indirizzo del cliente"]]) {
        const v = T(k, max, lab);
        if (v && v.errore) return v;
        anag[k] = v;
      }
      if (anag.cliente_email && !EMAIL.test(anag.cliente_email)) return e("e-mail del cliente: l'indirizzo non sembra valido");
      if (anag.cliente_telefono && !TELEFONO.test(anag.cliente_telefono)) return e("telefono del cliente: solo cifre, spazi e + ( ) - . /");
      if (opz.prezzo) {
        if (x.acconto != null && x.acconto !== "") {
          if (typeof x.acconto !== "number" || !isFinite(x.acconto) || x.acconto < 0 || r2(x.acconto) > 99999999.99) return e("acconto: importo non valido");
          anag.acconto = r2(x.acconto) > 0 ? r2(x.acconto) : null;
        } else anag.acconto = null;
      }
    }
    const stato = x.stato == null || x.stato === "" ? "confermata" : x.stato;
    if (STATI.indexOf(stato) < 0) return e("stato: " + STATI.join(", "));
    const ospC = x.ospiti_contratto;
    if (!Number.isInteger(ospC) || ospC < 1 || ospC > MAX_OSPITI) return e("persone da contratto: un numero intero da 1 a " + MAX_OSPITI);
    const ospiti = x.ospiti == null || x.ospiti === "" ? ospC : x.ospiti;
    if (!Number.isInteger(ospiti) || ospiti < 0 || ospiti > MAX_OSPITI) return e("partecipanti: un numero intero da 0 a " + MAX_OSPITI);
    let prezzo = null;
    if (opz && opz.prezzo && x.prezzo_persona != null && x.prezzo_persona !== "") {
      if (typeof x.prezzo_persona !== "number" || !isFinite(x.prezzo_persona) || x.prezzo_persona <= 0 || x.prezzo_persona > MAX_PREZZO) return e("prezzo a persona: un importo positivo");
      prezzo = r2(x.prezzo_persona);
      if (prezzo <= 0) return e("prezzo a persona: un importo positivo");
    }
    let nota = null;
    if (x.nota != null && String(x.nota).trim() !== "") {
      nota = String(x.nota).trim();
      if (nota.length > 2000 || CTRL_NOTA.test(nota)) return e("nota: al massimo 2000 caratteri");
    }
    const menu = [];
    if (x.menu != null) {
      if (!Array.isArray(x.menu)) return e("menu non valido");
      if (x.menu.length > MAX_RIGHE_MENU) return e("troppe righe nel menu (al massimo " + MAX_RIGHE_MENU + ")");
      for (let i = 0; i < x.menu.length; i++) {
        const r = x.menu[i], n = "riga " + (i + 1) + " del menu: ";
        if (!r || typeof r !== "object" || Array.isArray(r)) return e(n + "non valida");
        const nome = typeof r.nome === "string" ? pulito(r.nome) : "";
        if (!nome) return e(n + "scrivi il nome del piatto");
        if (nome.length > 160 || CTRL.test(nome)) return e(n + "nome: al massimo 160 caratteri");
        let sez = "";
        if (r.sez != null && String(r.sez).trim() !== "") {
          sez = pulito(r.sez);
          if (sez.length > 60 || CTRL.test(sez)) return e(n + "sezione: al massimo 60 caratteri");
        }
        let distinta = null;
        if (r.distinta != null && r.distinta !== "") {
          if (!Number.isInteger(r.distinta) || r.distinta < 1) return e(n + "distinta non valida");
          distinta = r.distinta;
        }
        const q = r.q == null || r.q === "" ? 1 : r.q;
        /* L'unità si ricorda nella riga: la cucina la legge anche senza i permessi del Food cost. */
        const um = r.um == null || r.um === "" ? "PORZ" : r.um;
        if (UM_MENU.indexOf(um) < 0) return e(n + "unità: " + UM_MENU.join(", "));
        const tipo = r.tipo ?? "";
        if (tipo !== "" && !TIPI_MENU_NOTI.some(([k]) => k === tipo) && !menuPersonalizzato(tipo)) return e(n + "tipo di menù non valido");
        /* D-311: PAX come nel Food cost: quante persone condividono UNA porzione (1 = una a testa, 4 = una ogni quattro). Solo per i piatti a porzioni. */
        let pax = null;
        if (r.pax != null && r.pax !== "") {
          if (um !== "PORZ" || !distinta) return e(n + "PAX: solo per i piatti a porzioni collegati a una distinta");
          if (!Number.isInteger(r.pax) || r.pax < 1 || r.pax > 5000) return e(n + "PAX: un numero intero da 1 a 5000");
          pax = r.pax;
        }
        if (!pax && (typeof q !== "number" || !isFinite(q) || q <= 0 || q > 1000)) return e(n + "quantità a persona: un numero maggiore di zero");
        menu.push({ sez, nome, distinta, q: pax ? r3(1 / pax) : r3(q), um, ...(pax ? { pax } : {}), ...(tipo ? { tipo } : {}) });
      }
    }
    if (anag.acconto != null && prezzo != null && anag.acconto > r2(prezzo * Math.max(ospC, ospiti))) return e("acconto: non puo' superare il totale della festa (" + r2(prezzo * Math.max(ospC, ospiti)) + " €)");
    const sale = x.sala === undefined ? {} : validaSala(x.sala, ospiti, anag.acconto, !!opz?.prezzo, !!(opz?.prezzo || opz?.cliente), menu, opz?.alphaConPrezzo, opz?.allestimento ?? !!opz?.prezzo);
    if (sale.errore) return sale;
    const tipiValidi = new Set(tipiMenu(sale.sala, menu).map(([k]) => k));
    if (menu.some(r => r.tipo ? !tipiValidi.has(r.tipo) : menuRimosso(sale.sala, "comune"))) return e("Una portata è assegnata a un menù non presente.");
    if (sale.sala && !sale.sala.coperti && menu.some(r => r.tipo)) return e("Imposta i coperti nei pannelli dei menù per usare portate dedicate.");
    return { ordine: Object.assign({ data: x.data, titolo, cliente, stato, ospiti_contratto: ospC, ospiti, prezzo_persona: prezzo, menu, nota }, anag, sale) };
  }

  /** I conti di una festa. Senza prezzo i soldi sono null (non zero: un numero che non c'e' non si inventa). */
  function economia(o) {
    const c = Number(o.ospiti_contratto) || 0, p = Number(o.ospiti) || 0;
    /* D-309: se la festa ha piu' menu con un costo a persona ciascuno (adulti 1, adulti 2, baby), il totale e' la somma persone × costo di ogni menu */
    const pm = o.sala && o.sala.prezzi, cp = o.sala && o.sala.coperti;
    const tipi = tipiMenu(o.sala, o.menu);
    if (pm && cp && tipi.some(([k]) => pm[k] > 0)) {
      const base = r2(tipi.reduce((t, [k]) => t + (Number(cp[k]) || 0) * (Number(pm[k]) || 0), 0)), n = tipi.reduce((t, [k]) => t + (Number(cp[k]) || 0), 0);
      const extra = Math.max(0, p - c), pagati = Math.max(c, p), medio = n > 0 ? r2(base / n) : null;
      return { pagati, extra, prezzo: medio, base, extraTot: medio != null ? r2(medio * extra) : null, totale: medio != null ? r2(base + medio * extra) : null, perMenu: true };
    }
    const pagati = Math.max(c, p), extra = Math.max(0, p - c);
    const prezzo = o.prezzo_persona != null && Number(o.prezzo_persona) > 0 ? Number(o.prezzo_persona) : null;
    if (prezzo == null) return { pagati, extra, prezzo: null, base: null, extraTot: null, totale: null };
    return { pagati, extra, prezzo, base: r2(prezzo * c), extraTot: r2(prezzo * extra), totale: r2(prezzo * pagati) };
  }

  /** La spesa di materia prima di una festa: la somma dei costi delle righe CONFERMATE. `senzaCosto` = confermate di cui non si conosce il costo. */
  function speso(righe) {
    let tot = 0, n = 0, senzaCosto = 0, totLista = 0;
    for (const r of Array.isArray(righe) ? righe : []) {
      if (r.costo != null) totLista += Number(r.costo);
      if (!r.confermata) continue;
      n++;
      if (r.costo == null) senzaCosto++; else tot += Number(r.costo);
    }
    return { speso: r2(tot), confermate: n, senzaCosto, totLista: r2(totLista), righe: (righe || []).length };
  }

  /** Gli EXTRA di una festa (D-260): spese di materia prima fuori dal menu, scritte a mano con una cifra e un'etichetta («50 cocktail in piu' rispetto al preventivo»).
   *  [{ descrizione, importo }] ripulite, o { errore }. Un importo e' sempre maggiore di zero: una spesa che non c'e' non si scrive. */
  const MAX_EXTRA = 30, MAX_IMPORTO_EXTRA = 1000000;
  function validaExtra(rr) {
    const e = m => ({ errore: m });
    if (rr == null) return { extra: [] };
    if (!Array.isArray(rr)) return e("extra non validi");
    if (rr.length > MAX_EXTRA) return e("troppi extra (al massimo " + MAX_EXTRA + ")");
    const out = [];
    for (let i = 0; i < rr.length; i++) {
      const x = rr[i], n = "extra " + (i + 1) + ": ";
      if (!x || typeof x !== "object" || Array.isArray(x)) return e(n + "non valido");
      const d = typeof x.descrizione === "string" ? pulito(x.descrizione) : "";
      if (!d) return e(n + "scrivi cos'è (es. «50 cocktail in più»)");
      if (d.length > 120 || CTRL.test(d)) return e(n + "descrizione: al massimo 120 caratteri");
      if (typeof x.importo !== "number" || !isFinite(x.importo) || x.importo <= 0 || x.importo > MAX_IMPORTO_EXTRA) return e(n + "importo: un numero maggiore di zero");
      out.push({ descrizione: d, importo: r2(x.importo) });
    }
    return { extra: out };
  }
  const sommaExtra = rr => r2((Array.isArray(rr) ? rr : []).reduce((t, x) => t + (Number(x && x.importo) || 0), 0));

  /** La QUANTITA' di una riga della lista corretta a mano (D-260): il costo la segue, allo stesso prezzo unitario. Senza costo (prodotto mai comprato) resta senza. */
  function quantitaNuova(riga, q) {
    if (typeof q !== "number" || !isFinite(q) || q <= 0 || q > 1e7) return { errore: "quantità: un numero maggiore di zero" };
    const nuova = r3(q), vecchia = Number(riga.quantita);
    if (nuova <= 0) return { errore: "quantità: troppo piccola" };
    return { quantita: nuova, costo: riga.costo == null || !(vecchia > 0) ? null : r2(Number(riga.costo) * nuova / vecchia) };
  }

  /** Il FOOD COST di una festa (D-260): quanto costa la materia prima di tutta la festa = la lista della spesa (da comprare + comprata) + gli extra.
   *  `speso` = cio' che e' gia' uscito (righe confermate + extra). Percentuale e totale solo se il costo a persona c'e' (livello 1). */
  function foodCost(o) {
    const lista = r2(Number(o.lista_tot) || 0), extra = r2(Number(o.extra_tot) || 0), tot = r2(lista + extra);
    const persone = Number(o.ospiti) || 0, e = economia(o);
    return { lista, extra, tot, speso: r2((Number(o.speso) || 0) + extra), perPersona: persone > 0 && tot > 0 ? r2(tot / persone) : null,
      pct: e.totale > 0 && tot > 0 ? Math.round(tot / e.totale * 1000) / 10 : null, senzaPrezzo: Number(o.n_senza_prezzo) || 0, incasso: e.totale };
  }

  /** Il menu in una riga di testo, per il registro modifiche e per le anteprime: «Antipasti: Bruschetta · Primi: Tagliolini ai frutti di mare (0,5)…» */
  function menuTesto(menu, sala) {
    const l = Array.isArray(menu) ? menu : [];
    if (!l.length) return "(menu vuoto)";
    const tipi = new Map(tipiMenu(sala, l));
    return l.length + (l.length === 1 ? " piatto: " : " piatti: ") + l.map(r => {
      const et = [nomeSceltoMenu({ sala }, r.tipo) || tipi.get(r.tipo), r.sez].filter(Boolean).join(" / ");
      return (et ? et + ": " : "") + r.nome + (r.pax > 1 ? " (PAX " + r.pax + ")" : r.q !== 1 ? " (" + String(r.q).replace(".", ",") + " a testa)" : "");
    }).join(" · ");
  }

  /** La chiave di un prodotto della lista della spesa: descrizione + fornitore + unita', senza maiuscole ne' spazi doppi. */
  const chiaveRiga = r => [r.descrizione, r.fornitore || "", r.unita || ""].map(s => String(s).trim().replace(/\s+/g, " ").toLowerCase()).join("|");

  /** Le righe della lista della spesa ripulite (stesso schema per browser e server), o { errore }. Righe con la stessa chiave si sommano. */
  const quantitaMancante = r => !r.manuale && /quantità mancante nella distinta/.test(r.per || "");
  function validaSpesa(rr, { vuota = false } = {}) {
    const e = m => ({ errore: m });
    if (!Array.isArray(rr) || (!rr.length && !vuota)) return e("la lista della spesa è vuota");
    if (rr.length > MAX_RIGHE_SPESA * 2) return e("troppi prodotti nella lista");
    const per = new Map();
    for (let i = 0; i < rr.length; i++) {
      const r = rr[i], n = "riga " + (i + 1) + ": ";
      if (!r || typeof r !== "object" || Array.isArray(r)) return e(n + "non valida");
      const desc = typeof r.descrizione === "string" ? pulito(r.descrizione) : "";
      if (!desc) return e(n + "manca il prodotto");
      if (desc.length > 300 || CTRL.test(desc)) return e(n + "prodotto: al massimo 300 caratteri");
      const forn = r.fornitore == null || r.fornitore === "" ? "" : pulito(String(r.fornitore));
      if (forn.length > 300 || CTRL.test(forn)) return e(n + "fornitore: al massimo 300 caratteri");
      const unita = r.unita == null || r.unita === "" ? "" : pulito(String(r.unita));
      if (unita.length > 20 || CTRL.test(unita)) return e(n + "unità: al massimo 20 caratteri");
      if (typeof r.quantita !== "number" || !isFinite(r.quantita) || r.quantita <= 0 || r.quantita > 1e7) return e(n + "quantità: un numero maggiore di zero");
      let costo = null;
      if (r.costo != null) {
        if (typeof r.costo !== "number" || !isFinite(r.costo) || r.costo < 0 || r.costo > 1e7) return e(n + "costo non valido");
        costo = r2(r.costo);
      }
      let perTxt = null;
      if (r.per != null && String(r.per).trim() !== "") { perTxt = String(r.per).trim().replace(/\s+/g, " ").slice(0, 300); if (CTRL.test(perTxt)) return e(n + "caratteri non ammessi"); }
      /* D-310: la colonna ha 3 decimali e il vincolo «quantita > 0». Una spezia da 0,4 g (0,0004 kg) arrotondata faceva 0: il database rifiutava TUTTA la lista
         («salvataggio non riuscito») per colpa di una riga. Il minimo scrivibile e' 0,001 nell'unita' della riga; il costo resta quello vero. */
      const riga = { descrizione: desc, fornitore: forn, unita, quantita: Math.max(0.001, r3(r.quantita)), costo, per: perTxt };
      const k = chiaveRiga(riga), x = per.get(k);
      if (!x) per.set(k, riga);
      else {
        const manca = quantitaMancante(x) || quantitaMancante(riga);
        x.quantita = r3(x.quantita + riga.quantita);
        x.costo = manca || (x.costo == null && riga.costo == null) ? null : r2((x.costo || 0) + (riga.costo || 0));
        if (riga.per && (!x.per || x.per.indexOf(riga.per) < 0)) x.per = ((x.per ? x.per + ", " : "") + riga.per).slice(0, 300);
        if (manca && !quantitaMancante(x)) x.per = ("Quantità da verificare: quantità mancante nella distinta · " + (x.per || "")).slice(0, 300);
      }
    }
    if (per.size > MAX_RIGHE_SPESA) return e("troppi prodotti nella lista (al massimo " + MAX_RIGHE_SPESA + ")");
    return { righe: [...per.values()] };
  }

  /** Rigenerare la lista NON butta quello che e' gia' stato confermato: di ogni prodotto resta da prendere solo la differenza fra il fabbisogno nuovo e il
   *  gia' confermato (arrivano 10 ospiti in piu': si prende il 10% in piu', non tutto da capo). `nuove` = righe validate, `confermate` = quelle gia' flaggate
   *  ({descrizione, fornitore, unita, quantita}). Ritorna le righe da inserire. */
  function integra(nuove, confermate) {
    const conf = new Map();
    // Le vecchie righe bloccate con quantità mancante sono storico, non merce già coperta: 0,001 era un segnaposto.
    for (const c of confermate || []) if (!quantitaMancante(c) || Number(c.quantita) > 0.001) conf.set(chiaveRiga(c), (conf.get(chiaveRiga(c)) || 0) + Number(c.quantita));
    const out = [];
    for (const r of nuove) {
      const c = conf.get(chiaveRiga(r)) || 0, resto = r3(r.quantita - c);
      if (resto <= 0 && !quantitaMancante(r)) continue;
      if (quantitaMancante(r)) { out.push({ ...r, quantita: Math.max(0.001, resto), costo: null, integrazione: c > 0 }); continue; }
      out.push(Object.assign({}, r, { quantita: resto, costo: r.costo == null ? null : r2(r.costo * resto / r.quantita), integrazione: c > 0 }));
    }
    return out;
  }

  /** I numeri delle feste SVOLTE (di un anno, o di tutti): quante, quante persone, quanto incassato, lo scontrino medio. Una festa senza prezzo
   *  non entra negli incassi e nelle medie (e viene contata a parte): un incasso che non si conosce non vale zero.
   *  D-260: la materia prima spesa comprende gli EXTRA scritti a mano; il food cost % e il margine sulla materia prima contano solo le feste che hanno
   *  sia l'incasso sia la spesa (una festa senza uno dei due non si stima); `mesi` = gli stessi numeri mese per mese, per il cruscotto. */
  /* `stati`: quali feste contano. Di default solo le svolte; «confermata» = contrattualizzata, non ancora svolta. */
  function statistiche(ordini, anno, stati) {
    const ok = Array.isArray(stati) && stati.length ? stati : ["svolta"];
    const l = (Array.isArray(ordini) ? ordini : []).filter(o => ok.indexOf(o.stato) >= 0 && (!anno || String(o.data).slice(0, 4) === String(anno)))
      .sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : (a.id || 0) - (b.id || 0)));
    let persone = 0, pagati = 0, incassato = 0, conPrezzo = 0, personeConPrezzo = 0, spesoTot = 0, conSpesa = 0, extraPersone = 0, extraIncasso = 0, extraMateria = 0;
    let fcIncasso = 0, fcSpeso = 0, fcFeste = 0, fcPersone = 0;
    const festa = [], mesi = new Map();
    for (const o of l) {
      persone += Number(o.ospiti) || 0;
      const e = economia(o);
      if (e.totale != null) { incassato += e.totale; pagati += e.pagati; conPrezzo++; personeConPrezzo += Number(o.ospiti) || 0; }
      extraPersone += e.extra; if (e.extraTot != null) extraIncasso += e.extraTot;
      const ext = Number(o.extra_tot) || 0; extraMateria += ext;
      const haSpesa = (o.n_confermate > 0) || ext > 0;
      const s = haSpesa ? r2((Number(o.speso) || 0) + ext) : null;
      if (s != null) { spesoTot += s; conSpesa++; }
      if (s != null && e.totale != null) { fcIncasso += e.totale; fcSpeso += s; fcFeste++; fcPersone += Number(o.ospiti) || 0; }
      festa.push({ id: o.id, data: o.data, titolo: o.titolo, ospiti: Number(o.ospiti) || 0, contratto: Number(o.ospiti_contratto) || 0, pagati: e.pagati, extra: e.extra, totale: e.totale, extraTot: e.extraTot, speso: s, extraMateria: ext,
        fcPct: s != null && e.totale > 0 ? Math.round(s / e.totale * 1000) / 10 : null, resta: s != null && e.totale != null ? r2(e.totale - s) : null });
      const ym = String(o.data).slice(0, 7), m = mesi.get(ym) || { ym, feste: 0, persone: 0, incassato: 0, speso: 0 };
      m.feste++; m.persone += Number(o.ospiti) || 0; if (e.totale != null) m.incassato += e.totale; if (s != null) m.speso += s;
      mesi.set(ym, m);
    }
    return {
      feste: l.length, persone, pagati, incassato: r2(incassato), conPrezzo, senzaPrezzo: l.length - conPrezzo,
      medioPersona: pagati > 0 ? r2(incassato / pagati) : null,         // lo «scontrino medio»: incasso diviso persone fatturate
      medioFesta: conPrezzo > 0 ? r2(incassato / conPrezzo) : null,
      speso: r2(spesoTot), conSpesa, festa,
      extraPersone, extraIncasso: r2(extraIncasso), extraMateria: r2(extraMateria),
      fc: { feste: fcFeste, incassato: r2(fcIncasso), speso: r2(fcSpeso), pct: fcIncasso > 0 ? Math.round(fcSpeso / fcIncasso * 1000) / 10 : null,
        resta: fcFeste ? r2(fcIncasso - fcSpeso) : null, restaPersona: fcPersone > 0 ? r2((fcIncasso - fcSpeso) / fcPersone) : null },
      mesi: [...mesi.values()].sort((a, b) => (a.ym < b.ym ? -1 : 1)).map(m => Object.assign(m, { incassato: r2(m.incassato), speso: r2(m.speso) })),
    };
  }

  return { STATI, NOME_STATO, SEZIONI, TIPI_MENU, ALLESTIMENTO, SERVIZI, RISERVATI, tipiMenu, alphaInUso, menuRimosso, menuPersonalizzato, normalizzaNomeMenu, chiaveNomeMenu, nomiMenuRiservati, MAX_MENU_PERSONALIZZATI, datiSala, copertiPer, nomeSceltoMenu, firmaMenu, MAX_OSPITI, MAX_RIGHE_MENU, MAX_RIGHE_SPESA, MAX_EXTRA, dataOk, valida, validaSpesa, validaExtra, sommaExtra, quantitaNuova, quantitaMancante, foodCost, integra, chiaveRiga, menuTesto, economia, speso, statistiche, r2, r3 };
});
