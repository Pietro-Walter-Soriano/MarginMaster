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
    /* Bluetooth, PIU' STAMPANTI (D-227). Un sito non puo' elencare i dispositivi Bluetooth: puo' usare solo quelli
       che il browser ricorda (getDevices) o che si scelgono dalla finestra. Si riconosce quindi OGNI NIIMBOT dal
       nome (B1, B21, D11…), si ascoltano tutte insieme e si usa la prima che si annuncia; se non si collega
       si passa alla successiva. Solo se nessuna risponde si apre la scelta a mano. */
    var perche = "";
    function prefissi() {
      var m = {};
      try { (NB.modelsLibrary || []).forEach(function(x) { m[String(x.model).split("_")[0]] = 1; }); } catch (e) {}
      var l = Object.keys(m);
      return l.length ? l : ["B1", "B21", "B3", "B11", "D11", "D110", "K3", "M2"];
    }
    function eNiimbot(n) { n = String(n || ""); return prefissi().some(function(p) { return n.indexOf(p) === 0; }); }
    function ultimaUsata() { try { return win.localStorage.getItem("tr_niimbot_ultima") || ""; } catch (e) { return ""; } }
    function ricorda(n) { try { win.localStorage.setItem("tr_niimbot_ultima", n || ""); } catch (e) {} }
    /* ordine di preferenza: l'ultima che ha funzionato, poi quella storica della cucina, poi le altre */
    function ordina(l) {
      var u = ultimaUsata();
      function peso(d) { return d.name === u ? 0 : d.name === nome ? 1 : 2; }
      return l.slice().sort(function(a, b) { return peso(a) - peso(b); });
    }
    function spento() { var e = new Error("Attivare Bluetooth"); e.bluetoothSpento = true; return e; }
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
      return nav.bluetooth.requestDevice({ filters: prefissi().map(function(p) { return { namePrefix: p }; }), optionalServices: c.getServiceUuidFilter() })
        .catch(function(e) {
          if (/user gesture/i.test(String(e && e.message))) throw serveTocco();
          throw /adapter/i.test(String(e && e.message)) ? spento() : e;
        })
        .then(function(d) {
          stato("Scelta: " + (d && d.name) + ". Mi collego (max 15 s)…");
          return conTempo(c.connect({ authorizedDevice: d }), 15000, "connessione dopo la scelta (" + (d && d.name) + ")")
            .then(function() { ricorda(d && d.name); win._nbNome = d && d.name; });
        })
        /* SEMPRE il client, mai il risultato di connect(): i percorsi che chiamano scegli() direttamente
           (iPhone, secondo tocco) non passano dal .then(function() { return c; }) finale, e stampa()
           riceverebbe l'oggetto sbagliato («modello non riconosciuto (id undefined)») */
        .then(function() { stato("Collegata. Preparo l'etichetta…"); return c; });
    }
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

    /* Ascolta insieme gli annunci di tutte le stampanti ricordate. Una periferica ricordata NON si collega finche'
       Chrome non l'ha vista annunciarsi (su Android e' la causa tipica di «no longer in range»). Ritorna quelle viste,
       nell'ordine di preferenza; si ferma 0,6 s dopo la prima per dare tempo anche alle altre. */
    function cercaInAria(devs, ms) {
      var daAscoltare = devs.filter(function(d) { return d.watchAdvertisements; });
      if (!daAscoltare.length) return Promise.resolve([]);
      return new Promise(function(fine) {
        var ac = typeof win.AbortController === "function" ? new win.AbortController() : null;
        var visti = [], finito = false, t2 = null;
        function chiudi() {
          if (finito) return; finito = true;
          clearTimeout(t); clearTimeout(t2);
          daAscoltare.forEach(function(d) { try { d.removeEventListener("advertisementreceived", d._nbV); } catch (e) {} });
          try { ac && ac.abort(); } catch (e) {}
          fine(ordina(visti));
        }
        var t = setTimeout(chiudi, ms || 6000);
        daAscoltare.forEach(function(d) {
          d._nbV = function() { if (visti.indexOf(d) < 0) visti.push(d); if (!t2) t2 = setTimeout(chiudi, 600); };
          d.addEventListener("advertisementreceived", d._nbV);
          try {
            var pr = d.watchAdvertisements(ac ? { signal: ac.signal } : undefined);
            if (pr && pr.catch) pr.catch(function() {});
          } catch (e) {}
        });
      });
    }
    /* Collega UNA stampante: piu' tentativi se si e' vista in aria, uno solo se ce ne sono altre da provare. */
    function provaUna(dev, viste, tutte) {
      var visto = viste.indexOf(dev) >= 0;
      var tentativi = visto ? 2 : (tutte.length === 1 ? 3 : 1), n = 0;
      function giro() {
        stato("Collegamento a " + dev.name + (n ? " (tentativo " + (n + 1) + ")" : "") + (visto ? "" : " (non si annuncia)") + "…");
        return conTempo(c.connect({ authorizedDevice: dev }), 15000, "connessione a " + dev.name).then(function() {
          /* collegata ma il modello non e' stato letto: non e' utilizzabile, si passa alla prossima */
          if (c.getModelMetadata && !c.getModelMetadata()) {
            try { c.disconnect(); } catch (e) {}
            throw new Error("modello non letto");
          }
          ricorda(dev.name); win._nbNome = dev.name;
          return c;
        }).catch(function(e) {
          if (++n < tentativi) return new Promise(function(f) { setTimeout(f, 1200); }).then(giro);
          throw e;
        });
      }
      return giro();
    }
    function provaTutte(devs) {
      var errori = [];
      stato("Cerco le stampanti accese (" + devs.map(function(d) { return d.name; }).join(", ") + ")…");
      return cercaInAria(devs, 6000).then(function(viste) {
        var ordine = viste.concat(ordina(devs.filter(function(d) { return viste.indexOf(d) < 0; })));
        var i = 0;
        function prossima() {
          if (i >= ordine.length) {
            perche = "nessuna stampante risponde (" + errori.join("; ").slice(0, 160) + ")";
            return scegli();
          }
          var dev = ordine[i++];
          return provaUna(dev, viste, ordine).catch(function(e) {
            errori.push(dev.name + ": " + String((e && e.message) || e).slice(0, 60));
            if (i < ordine.length) stato(dev.name + " non risponde: provo " + ordine[i].name + "…");
            return prossima();
          });
        }
        return prossima();
      });
    }
    return acceso.then(function(ok) {
      if (!ok) throw spento();
      if (!nav.bluetooth || !nav.bluetooth.getDevices) { perche = "questo Chrome non puo' ricordare la stampante (manca getDevices)"; return []; }
      stato("Cerco le stampanti già abbinate…");
      return conTempo(nav.bluetooth.getDevices(), 1500, "elenco stampanti abbinate").then(function(l) {
        var mie = ordina((l || []).filter(function(x) { return eNiimbot(x.name); }));
        if (!mie.length) perche = (l && l.length) ? "Chrome ricorda " + l.length + " periferiche ma nessuna e' una stampante NIIMBOT" : "Chrome non ha nessuna stampante gia' abbinata a questo sito";
        return mie;
      }).catch(function(e) { perche = "getDevices non riesce (" + String((e && e.message) || (e && e.name) || e).slice(0, 70) + ")"; return []; });
    }).then(function(devs) {
      if (!devs.length) return scegli();
      return provaTutte(devs);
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
      /* Misura del disegno PER STAMPANTE (D-227): la B1 Pro e' 300 dpi con testina da 567 px, una B1/B21 normale
         e' 203 dpi con testina da 384 px. Un disegno largo 560 px su una testina da 384 esce dalla testina e la
         stampa puo' venire bianca. Si parte dalla misura vera dell'etichetta (47,5 × 30 mm) in punti della
         stampante, la larghezza resta dentro la testina e multipla di 8; il disegno si scala di conseguenza. */
      var dpi = meta.dpi || 300, testina = meta.printheadPixels || ET_PX.w;
      var cw = Math.floor(Math.min(testina, 47.5 * dpi / 25.4) / 8) * 8;
      var ch = Math.round(30 * dpi / 25.4);
      var cv = win.document.createElement("canvas");
      cv.width = cw; cv.height = ch;
      var ctx = cv.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cw, ch);
      if (ctx.scale) ctx.scale(cw / ET_PX.w, ch / ET_PX.h);
      win._nbMisura = meta.model + " " + cw + "×" + ch + " px, " + dpi + " dpi";
      var r = disegna(ctx, dati, ET_PX.w, ET_PX.h);
      /* un allergene tagliato in fondo non si stampa mai */
      if (!r.ok) throw new Error("il testo non entra nell'etichetta nemmeno al carattere minimo: accorcia il nome o il lotto");
      soglia(ctx, cw, ch);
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
        .then(function() { return { modello: meta.model, copie: copie, nome: win._nbNome || "", misura: win._nbMisura || "" }; });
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
