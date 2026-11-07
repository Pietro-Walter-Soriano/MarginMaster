/* MEDUZA · stampa diretta dell'etichetta sulla NIIMBOT B1 Pro (D-226).
 *
 * Il browser parla con la stampante da solo (Web Bluetooth o Web Serial/USB): niente PDF, niente
 * app NIIMBOT. Il protocollo e' della libreria open source niimbluelib (MIT), copiata in
 * private/niimbluelib-0.49.1.min.js, servita dal gate solo dopo il login (api/gate.js): nessun dato esce
 * dal computer, va tutto dal browser alla stampante.
 *
 *   EtichettaNiimbot.supportato(win)          il browser sa fare Bluetooth o USB?
 *   EtichettaNiimbot.disegna(ctx, dati, W, H) disegna l'etichetta (testo che si rimpicciolisce finche'
 *                                             ci sta tutto); {ok:false} se non ci sta nemmeno al minimo
 *   EtichettaNiimbot.stampa(win, dati, opz)   collega, disegna su canvas, stampa; Promise
 *
 * `dati` = { nome, lotto, prep, abb (stringa o null), scad, allergeni[], cons, dec (bool) }, tutto gia'
 * formattato: qui si disegna soltanto.
 *
 * Formato: rotolo 50×30 mm, testina B1 Pro 567 px a 300 dpi (≈11,8 px/mm). Il canvas e' largo 560 (multiplo
 * di 8, 47 mm) e alto 354 (30 mm): la larghezza dell'etichetta sta sulla testina, la stampa esce in orizzontale.
 * Se il rotolo cambia, si toccano ET_PX e ETICHETTA_MM in views_tracciabilita.js insieme. */
var EtichettaNiimbot = (function() {
  "use strict";
  var ET_PX = { w: 560, h: 354 };
  var LIB = "/niimbluelib-0.49.1.min.js";
  var FONT = "Arial, Helvetica, sans-serif";
  /* La stampante della cucina: e' la sola che il browser propone. Per cambiarla basta il nome qui. */
  var NOME_STAMPANTE = "B1 Pro-I312030341";
  var PAD_X = 12, PAD_Y = 10, FILO = 3;

  function font(ctx, u, k, b) { ctx.font = (b ? "bold " : "") + Math.round(u * k) + "px " + FONT; }

  /* Spezza i pezzi di testo in righe larghe al massimo maxW: per parole, e una parola piu' larga della
     riga (un lotto senza spazi) si spezza a caratteri. Ritorna [{parti:[{t,b}], w}]. */
  function righe(ctx, segs, u, k, maxW) {
    var out = [{ parti: [], w: 0 }];
    function riga() { return out[out.length - 1]; }
    function metti(t, b, w) {
      var r = riga();
      var ult = r.parti[r.parti.length - 1];
      if (ult && ult.b === b) ult.t += t; else r.parti.push({ t: t, b: b });
      r.w += w;
    }
    function nuova() { out.push({ parti: [], w: 0 }); }
    segs.forEach(function(s) {
      font(ctx, u, k, s.b);
      var tok = String(s.t).match(/\S+\s*|\s+/g) || [];
      tok.forEach(function(t) {
        var nudo = t.replace(/\s+$/, "");
        var w = ctx.measureText(t).width, wn = ctx.measureText(nudo).width;
        if (riga().w > 0 && riga().w + wn > maxW) nuova();
        if (riga().w === 0 && /^\s+$/.test(t)) return;
        if (wn <= maxW - riga().w) { metti(t, s.b, w); return; }
        /* parola piu' larga della riga: a caratteri */
        for (var i = 0; i < t.length; i++) {
          var c = t.charAt(i), wc = ctx.measureText(c).width;
          if (riga().w > 0 && riga().w + wc > maxW) nuova();
          metti(c, s.b, wc);
        }
      });
    });
    out.forEach(function(r) {
      var ult = r.parti[r.parti.length - 1];
      if (ult) { var t = ult.t.replace(/\s+$/, ""); if (t !== ult.t) { font(ctx, u, k, ult.b); r.w -= ctx.measureText(ult.t).width - ctx.measureText(t).width; ult.t = t; } }
    });
    return out;
  }

  /* Una passata di impaginazione con corpo base `u` px. disegna=false: misura soltanto.
     Ritorna { ok, hAlto, hBasso } — l'altezza del blocco in alto e di quello ancorato al fondo. */
  function passata(ctx, d, u, W, H, disegna, yFondo) {
    var maxW = W - 2 * PAD_X, ok = true;
    function filo(y) { if (disegna) ctx.fillRect(PAD_X, y, maxW, FILO); return y + FILO; }
    function testo(y, segs, k, lh) {
      var rr = righe(ctx, segs, u, k, maxW);
      rr.forEach(function(r) {
        if (r.w > maxW + 0.5) ok = false;
        if (disegna) {
          var x = PAD_X;
          ctx.textBaseline = "top";
          r.parti.forEach(function(p) { font(ctx, u, k, p.b); ctx.fillText(p.t, x, y); x += ctx.measureText(p.t).width; });
        }
        y += Math.round(u * k * lh);
      });
      return y;
    }
    /* due testi sulla stessa riga: uno a sinistra, uno a destra */
    function coppia(y, sx, dx, k) {
      var wS = 0, wD = 0;
      sx.forEach(function(p) { font(ctx, u, k, p.b); wS += ctx.measureText(p.t).width; });
      dx.forEach(function(p) { font(ctx, u, k, p.b); wD += ctx.measureText(p.t).width; });
      if (wS + wD + u * 0.6 > maxW) ok = false;
      if (disegna) {
        ctx.textBaseline = "top";
        var x = PAD_X;
        sx.forEach(function(p) { font(ctx, u, k, p.b); ctx.fillText(p.t, x, y); x += ctx.measureText(p.t).width; });
        x = PAD_X + maxW - wD;
        dx.forEach(function(p) { font(ctx, u, k, p.b); ctx.fillText(p.t, x, y); x += ctx.measureText(p.t).width; });
      }
      return y + Math.round(u * k * 1.12);
    }
    var gap = Math.max(2, Math.round(u * 0.08));

    /* blocco in alto */
    var y = PAD_Y;
    y = testo(y, [{ t: String(d.nome || "").toUpperCase(), b: true }], 1.3, 1.05);
    y = testo(y, [{ t: "Lotto: " }, { t: d.lotto || "", b: true }], 1, 1.12);
    y += gap; y = filo(y) + gap;
    y = coppia(y, [{ t: "Prep. " }, { t: d.prep || "", b: true }],
      d.abb ? [{ t: "Abb. " }, { t: d.abb, b: true }] : [], 1);
    y += gap; y = filo(y) + gap;
    y = coppia(y, [{ t: "SCADENZA", b: true }], [{ t: d.scad || "", b: true }], 1.2);
    y += gap; y = filo(y) + gap;
    var all = (d.allergeni || []).length ? String(d.allergeni.join(", ")).toUpperCase() : "";
    y = testo(y, [{ t: "Allergeni: " }, all ? { t: all, b: true } : { t: "nessuno dichiarato" }], 1, 1.12);
    var hAlto = y - PAD_Y;

    /* blocco ancorato al fondo: conservazione e, a -18, la riga del decongelamento */
    var yb = disegna ? yFondo : 0;
    yb += gap; yb = filo(yb) + gap;
    yb = testo(yb, [{ t: d.cons || "", b: true }], 1, 1.12);
    if (d.dec) {
      var yd = yb + gap, hd = Math.round(u * 1.3);
      font(ctx, u, 1, false);
      var wt = ctx.measureText("Decongelato il ").width;
      if (wt + u * 4 > maxW) ok = false;
      if (disegna) {
        ctx.textBaseline = "top";
        ctx.fillText("Decongelato il", PAD_X, yd + hd - Math.round(u * 1.05));
        ctx.fillRect(PAD_X + wt, yd + hd - 2, maxW - wt, 2);
      }
      yb = yd + hd;
    }
    return { ok: ok, hAlto: hAlto, hBasso: yb - (disegna ? yFondo : 0) };
  }

  /* Disegna l'etichetta su un contesto 2D gia' bianco. Ritorna { ok, u } */
  function disegna(ctx, d, W, H) {
    W = W || ET_PX.w; H = H || ET_PX.h;
    var u = 32, p;
    for (; u >= 16; u--) {
      p = passata(ctx, d, u, W, H, false, 0);
      if (p.ok && PAD_Y + p.hAlto + p.hBasso <= H - PAD_Y) break;
    }
    p = passata(ctx, d, u, W, H, false, 0);
    var entra = p.ok && PAD_Y + p.hAlto + p.hBasso <= H - PAD_Y;
    ctx.fillStyle = "#000";
    passata(ctx, d, u, W, H, true, H - PAD_Y - p.hBasso);
    return { ok: entra, u: u };
  }

  /* Il codificatore della libreria tratta ogni pixel non bianco come nero: il testo antialias
     (grigi) uscirebbe impastato. Si riduce a bianco/nero puro prima di mandarlo. */
  function soglia(ctx, W, H) {
    var im = ctx.getImageData(0, 0, W, H), px = im.data;
    for (var i = 0; i < px.length; i += 4) {
      var lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      var v = lum < 170 ? 0 : 255;
      px[i] = px[i + 1] = px[i + 2] = v; px[i + 3] = 255;
    }
    ctx.putImageData(im, 0, 0);
  }

  function supportato(win) {
    var n = win && win.navigator;
    return !!(n && (n.bluetooth || n.serial) && win.isSecureContext !== false);
  }

  /* La libreria si carica DENTRO la finestra dell'etichetta: Web Bluetooth/Serial vogliono il click
     (l'attivazione) nella stessa finestra che chiama requestDevice/requestPort. */
  function carica(win, base) {
    return new Promise(function(ok, ko) {
      if (win.niimbluelib) return ok(win.niimbluelib);
      var s = win.document.createElement("script");
      /* la finestra e' about:blank (location.origin = "null"): l'indirizzo del sito lo da' chi l'ha aperta */
      s.src = (base || win.location.origin) + LIB;
      s.onload = function() { win.niimbluelib ? ok(win.niimbluelib) : ko(new Error("libreria di stampa non valida")); };
      s.onerror = function() { ko(new Error("libreria di stampa non raggiungibile (" + LIB + ")")); };
      win.document.head.appendChild(s);
    });
  }

  /* Un passo che non risponde non deve lasciare «Collegamento…» per sempre: dopo `ms` si ferma e dice QUALE passo era. */
  function conTempo(pr, ms, passo) {
    return new Promise(function(ok, ko) {
      var t = setTimeout(function() { ko(new Error("nessuna risposta in " + Math.round(ms / 1000) + " s al passo: " + passo)); }, ms);
      Promise.resolve(pr).then(function(v) { clearTimeout(t); ok(v); }, function(e) { clearTimeout(t); ko(e); });
    });
  }

  /* Il collegamento vale per UNA stampa: stampa() lo molla alla fine (vedi rilascia). Se la finestra
     si chiude nel mezzo, lo molla pagehide. */
  function collega(win, NB, via, nome, stato) {
    var c = win._nbClient;
    if (c && c.isConnected && c.isConnected()) return Promise.resolve(c);
    var usb = via === "usb";
    c = NB.instantiateClient(usb ? "serial" : "bluetooth");
    win._nbClient = c;
    /* conteggio dei pacchetti che arrivano dalla stampante: serve a dire, se il modello non risulta, se la
       stampante ha risposto o no */
    win._nbRx = 0; win._nbDisc = 0;
    try { c.on("packetreceived", function() { win._nbRx++; }); c.on("disconnect", function() { win._nbDisc++; }); } catch (e) {}
    if (!win._nbChiudi) {
      win._nbChiudi = true;
      win.addEventListener("pagehide", function() { try { win._nbClient && win._nbClient.disconnect(); } catch (e) {} });
    }
    stato(usb ? "Collegamento USB: scegli la stampante nella finestra del browser…" : "Collegamento a " + nome + "…");
    var nav = win.navigator;
    /* USB: la porta gia' autorizzata, altrimenti la scelta a mano */
    if (usb) {
      var pp = nav.serial && nav.serial.getPorts ? nav.serial.getPorts() : Promise.resolve([]);
      return pp.catch(function() { return []; }).then(function(l) {
        return c.connect(l && l[0] ? { authorizedPort: l[0] } : undefined);
      }).then(function() { return c; });
    }
    /* Bluetooth, sempre la stessa stampante: prima quella gia' abbinata a questo browser (nessuna
       finestra), altrimenti la finestra di scelta con SOLO lei in elenco (un clic su «Associa»). */
    var perche = "";
    function spento() { var e = new Error("Attivare Bluetooth"); e.bluetoothSpento = true; return e; }
    /* Bluetooth spento (o PC senza scheda): getAvailability() dice false. Se il browser non lo sa dire, si prova lo stesso. */
    /* SECONDO TOCCO dopo «La stampante non risponde»: la finestra di scelta va aperta SUBITO, dentro il tocco.
       Chrome/Bluefy la concedono solo per pochi secondi dopo un tocco: ogni controllo fatto prima (Bluetooth
       acceso, stampanti abbinate) puo' consumarli e si ricadrebbe per sempre nello stesso messaggio. */
    if (win._nbScegli) { perche = win._nbMotivo || "scelta a mano"; return scegli(); }
    /* iPhone/iPad (Bluefy, Safari): misurato che getDevices() non risponde mai, e WebKit concede il tocco per
       ~1 s: ogni controllo prima di requestDevice lo consuma. Qui si apre SUBITO la scelta della stampante
       (con un solo tocco su «Associa»); Bluetooth spento = errore «adapter» di requestDevice, gia' gestito. */
    var uaStr = String((nav && nav.userAgent) || "");
    if (/iPhone|iPad|iPod/.test(uaStr) || (/Macintosh/.test(uaStr) && (nav.maxTouchPoints || 0) > 1)) {
      perche = "iPhone/iPad: il browser non ricorda la stampante, va scelta a ogni stampa";
      return scegli();
    }
    stato("Controllo il Bluetooth…");
    var acceso = nav.bluetooth && nav.bluetooth.getAvailability
      ? conTempo(nav.bluetooth.getAvailability(), 4000, "controllo Bluetooth").catch(function() { return true; }) : Promise.resolve(true);
    /* Chrome apre la finestra di scelta solo entro pochi secondi da un tocco. Dopo i tentativi falliti il tocco
       e' scaduto: invece di un errore incomprensibile si chiede di toccare di nuovo «Stampa», e quel secondo
       tocco va DRITTO alla scelta (win._nbScegli), senza rifare i tentativi. */
    function serveTocco() {
      var e = new Error("Stampante non raggiunta: tocca ancora Stampa per sceglierla");
      e.serveTocco = true; win._nbScegli = true;
      /* il motivo dei tentativi falliti si ricorda: al tocco dopo non si rifanno, ma va detto lo stesso */
      if (perche) win._nbMotivo = perche;
      e.motivo = win._nbMotivo || "";
      return e;
    }
    function scegli() {
      var ua = nav.userActivation;
      if (ua && ua.isActive === false) throw serveTocco();
      win._nbScegli = false;
      stato("Scegli la stampante nella finestra del browser (" + (perche || "scelta a mano") + ")…");
      return nav.bluetooth.requestDevice({ filters: [{ name: nome }], optionalServices: c.getServiceUuidFilter() })
        .catch(function(e) {
          if (/user gesture/i.test(String(e && e.message))) throw serveTocco();
          throw /adapter/i.test(String(e && e.message)) ? spento() : e;
        })
        .then(function(d) {
          stato("Scelta: " + (d && d.name) + ". Mi collego (max 15 s)…");
          return conTempo(c.connect({ authorizedDevice: d }), 15000, "connessione dopo la scelta (" + (d && d.name) + ")");
        })
        /* SEMPRE il client, mai il risultato di connect(): i percorsi che chiamano scegli() direttamente
           (iPhone, secondo tocco) non passano dal .then(function() { return c; }) finale, e stampa()
           riceverebbe l'oggetto sbagliato («modello non riconosciuto (id undefined)») */
        .then(function() { stato("Collegata. Preparo l'etichetta…"); return c; });
    }
    return acceso.then(function(ok) {
      if (!ok) throw spento();
      if (!nav.bluetooth || !nav.bluetooth.getDevices) { perche = "questo Chrome non puo' ricordare la stampante (manca getDevices)"; return undefined; }
      stato("Cerco la stampante già abbinata…");
      return conTempo(nav.bluetooth.getDevices(), 1500, "elenco stampanti abbinate").then(function(l) {
        l = l || [];
        var d = l.filter(function(x) { return x.name === nome; })[0];
        if (!d) perche = l.length ? "Chrome ricorda altre " + l.length + " periferiche ma non " + nome : "Chrome non ha nessuna stampante gia' abbinata a questo sito";
        return d;
      }).catch(function(e) { perche = "getDevices non riesce (" + String((e && e.message) || (e && e.name) || e).slice(0, 70) + ")"; });
    }).then(function(dev) {
      if (!dev || dev === "scegli") return scegli();
      /* Stampante gia' abbinata: ci si collega senza finestra. Subito dopo una stampa la B1 Pro impiega
         qualche secondo a rimettersi in ascolto («no longer in range»): si riprova un paio di volte, e
         se non risponde si chiede un nuovo tocco. */
      var tentativo = 0;
      /* Una periferica ricordata (getDevices) NON si collega finche' Chrome non l'ha vista annunciarsi:
         su Android e' la causa tipica di «no longer in range». Si ascolta l'annuncio (watchAdvertisements)
         e si collega appena arriva; se non arriva entro 6 s si prova lo stesso. */
      function vistaInAria() {
        if (!dev.watchAdvertisements) return Promise.resolve("senza watchAdvertisements");
        return new Promise(function(fine) {
          var ac = typeof win.AbortController === "function" ? new win.AbortController() : null;
          var finito = false;
          function chiudi(esito) {
            if (finito) return; finito = true;
            clearTimeout(t);
            try { dev.removeEventListener("advertisementreceived", visto); } catch (e) {}
            try { ac && ac.abort(); } catch (e) {}
            fine(esito);
          }
          function visto() { chiudi("annuncio ricevuto"); }
          var t = setTimeout(function() { chiudi("nessun annuncio in 6 s"); }, 6000);
          dev.addEventListener("advertisementreceived", visto);
          try {
            var pr = dev.watchAdvertisements(ac ? { signal: ac.signal } : undefined);
            if (pr && pr.catch) pr.catch(function(e) { chiudi("watchAdvertisements: " + (e && e.name)); });
          } catch (e) { chiudi("watchAdvertisements: " + (e && e.name)); }
        });
      }
      var esitoAria = "";
      function prova() {
        stato("Collegamento a " + nome + (tentativo ? " (tentativo " + (tentativo + 1) + ")" : "") + "…");
        return vistaInAria().then(function(esito) {
          esitoAria = esito;
          stato("Collegamento a " + nome + ": annuncio — " + esito + "; connessione…");
          return conTempo(c.connect({ authorizedDevice: dev }), 15000, "connessione alla stampante");
        }).catch(function(e) {
          if (++tentativo < 3) return new Promise(function(f) { setTimeout(f, 1200); }).then(prova);
          perche = "la stampante ricordata non risponde (" + esitoAria + "; " + String((e && e.message) || e).slice(0, 60) + ")";
          return scegli();
        });
      }
      return prova();
    }).then(function() { return c; });
  }

  function stampa(win, dati, opz) {
    opz = opz || {};
    var stato = opz.stato || function() {};
    var copie = Math.max(1, Math.min(50, Math.round(opz.copie) || 1));
    var NB, client;
    return carica(win, opz.base).then(function(lib) {
      NB = lib;
      return collega(win, NB, opz.via, opz.nome || NOME_STAMPANTE, stato);
    }).then(function(c) {
      client = c;
      function leggi() {
        return { meta: client.getModelMetadata && client.getModelMetadata(), tipo: client.getPrintTaskType && client.getPrintTaskType() };
      }
      var m0 = leggi();
      /* modello non letto alla connessione: un secondo tentativo, se la stampante e' ancora li' */
      var ripr = (!m0.meta || !m0.tipo) && client.isConnected && client.isConnected() && client.fetchPrinterInfo
        ? (stato("Leggo il modello della stampante…"), conTempo(client.fetchPrinterInfo(), 8000, "lettura del modello").catch(function() {}))
        : Promise.resolve();
      return ripr.then(function() { return leggi(); });
    }).then(function(m1) {
      var meta = m1.meta, tipo = m1.tipo;
      if (!meta || !tipo) {
        var info = client.getPrinterInfo ? client.getPrinterInfo() : {};
        throw new Error("modello di stampante non riconosciuto (id " + (info && info.modelId) + ", protocollo " + (info && info.protocolVersion)
          + "; collegata: " + (client.isConnected && client.isConnected() ? "si" : "NO, si e' scollegata") + ", risposte ricevute: " + (win._nbRx | 0)
          + ", scollegamenti: " + (win._nbDisc | 0) + ")");
      }
      var cv = win.document.createElement("canvas");
      cv.width = ET_PX.w; cv.height = ET_PX.h;
      var ctx = cv.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
      var r = disegna(ctx, dati, cv.width, cv.height);
      /* un allergene tagliato in fondo non si stampa mai */
      if (!r.ok) throw new Error("il testo non entra nell'etichetta nemmeno al carattere minimo: accorcia il nome o il lotto");
      soglia(ctx, cv.width, cv.height);
      var dens = Math.max(meta.densityMin, Math.min(meta.densityMax, Math.round(opz.densita) || meta.densityDefault));
      var img = NB.ImageEncoder.encodeCanvas(cv, NB.PageColorType.SingleColor, meta.printDirection);
      var task = client.protocol.newPrintTask(tipo, {
        totalPages: copie, statusPollIntervalMs: 100, statusTimeoutMs: 8000,
        pageColor: NB.PageColorType.SingleColor, density: dens
      });
      stato("Collegata (" + meta.model + ", " + tipo + "). Invio l'etichetta…");
      return conTempo(task.printInit(), 10000, "avvio stampa")
        .then(function() { stato("Invio dell'immagine…"); return conTempo(task.printPage(img, copie), 30000, "invio dell'immagine"); })
        .then(function() { stato("Attendo la stampante…"); return conTempo(task.waitForPageFinished(), 20000, "pagina stampata"); })
        .then(function() { return conTempo(task.waitForFinished(), 20000, "fine stampa"); })
        .then(function() { return task.printEnd(); }, function(e) {
          return Promise.resolve().then(function() { return task.printEnd(); }).catch(function() {}).then(function() { throw e; });
        })
        .then(function() { return { modello: meta.model, copie: copie }; });
    }).then(function(r) { return rilascia(win).then(function() { return r; }); },
            function(e) { return rilascia(win).then(function() { throw e; }); });
  }

  /* La B1 Pro parla con un dispositivo alla volta e, agganciata, smette di annunciarsi: tenerla aperta
     dopo la stampa la nasconde al telefono («Bluetooth device is no longer in range»). Si molla sempre,
     a stampa finita o fallita; la prossima stampa si ricollega da sola, senza finestre. */
  function rilascia(win) {
    var c = win._nbClient;
    win._nbClient = null;
    if (!c) return Promise.resolve();
    try { return Promise.resolve(c.disconnect()).catch(function() {}); } catch (e) { return Promise.resolve(); }
  }

  return { ET_PX: ET_PX, disegna: disegna, soglia: soglia, stampa: stampa, supportato: supportato, carica: carica };
})();
