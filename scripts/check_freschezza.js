/* MEDUZA · check_freschezza.js — il cartello "dati non aggiornati" COMPARE DAVVERO?
 *
 * Perche' esiste un test solo per un avviso: e' l'unico modo in cui il CLIENTE si accorge
 * che il notturno e' morto senza dipendere dalla sentinella su Telegram. Un avviso di
 * guasto che non compare e' peggio dell'assenza dell'avviso, perche' ci si conta.
 *
 * Non verifica che il codice contenga l'`if` (grep basterebbe): carica il bundle vero in
 * jsdom sul payload vero di `payload_cache`, cambiando SOLO `meta.database_generato`, e
 * legge il DOM prodotto. La prima versione passava un grep e sbagliava: a 30 h scriveva
 * "DA 1 GIORNO", arrotondando per difetto l'eta' dei dati esattamente nel cartello che
 * esiste per dichiararla.
 *
 * Serve `DATABASE_URL_UNPOOLED` e `private/cruscotto.html` (node scripts/web_guscio.js).
 */
const fs=require("fs"),path=require("path"),zlib=require("zlib");
const {JSDOM}=require("jsdom");const {Client}=require("pg");
const ROOT=process.cwd();
const ORDINE=["match.js","app.js","views1.js","views3.js","cockpit.js","views_tracciabilita.js","views2.js"];
const bundle=ORDINE.map(f=>fs.readFileSync(path.join(ROOT,"src",f),"utf8")).join("\n;\n");
const html=fs.readFileSync(path.join(ROOT,"private","cruscotto.html"),"utf8");

/* Con `sel` restituisce il testo di QUEL nodo, non di tutta la pagina: per l'ora
 * dell'ultimo aggiornamento serve il contenuto esatto del footer, e un match su tutto
 * il body passerebbe anche se la stringa giusta comparisse da un'altra parte. */
function rendi(D,sel){
  const dom=new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g,""),{runScripts:"outside-only",pretendToBeVisual:true});
  const w=dom.window;
  w.HTMLCanvasElement.prototype.getContext=()=>({scale(){},beginPath(){},arc(){},fill(){},stroke(){},
    moveTo(){},lineTo(){},fillText(){},createLinearGradient:()=>({addColorStop(){}}),fillRect(){},
    closePath(){},save(){},restore(){},translate(){},rotate(){},measureText:()=>({width:10}),setLineDash(){}});
  w.eval("var DATA="+JSON.stringify(D)+";");
  w.eval(bundle);
  if(sel){const n=w.document.querySelector(sel);return n?n.textContent.trim():null;}
  return w.document.body.textContent.replace(/\s+/g," ");
}
(async()=>{
  const u=(process.env.DATABASE_URL_UNPOOLED||"").replace(/^["']|["']$/g,"");
  const c=new Client({connectionString:u,ssl:{rejectUnauthorized:false}});await c.connect();
  const r=await c.query("SELECT gz FROM payload_cache WHERE finestra='9m'");await c.end();
  const base=JSON.parse(zlib.gunzipSync(r.rows[0].gz));
  let bad=0;const ok=m=>console.log("ok   "+m);const ko=m=>{bad=1;console.log("FAIL "+m)};
  const iso=h=>new Date(Date.now()-h*36e5).toISOString();

  // A. fresco (2 h): nessun cartello
  let D=JSON.parse(JSON.stringify(base));D.meta.database_generato=iso(2);
  let t=rendi(D);
  /NON AGGIORNATI/.test(t)?ko("payload di 2 h: cartello comparso, doveva tacere"):ok("payload fresco (2 h): nessun avviso (un avviso quotidiano e' un avviso che nessuno legge)");

  // B. 25 h: ancora sotto soglia
  D=JSON.parse(JSON.stringify(base));D.meta.database_generato=iso(25);
  t=rendi(D);
  /NON AGGIORNATI/.test(t)?ko("25 h: cartello comparso sotto la soglia di 26 h"):ok("25 h: sotto soglia, tace (il notturno delle 3:15 puo' slittare)");

  // C. 30 h: deve comparire, in ore
  D=JSON.parse(JSON.stringify(base));D.meta.database_generato=iso(30);
  t=rendi(D);
  /NON AGGIORNATI DA 30 ORE/.test(t)?ok("30 h: 'DATI NON AGGIORNATI DA 30 ORE' a schermo"):ko("30 h: atteso l'avviso in ore, trovato: "+(t.match(/NON AGGIORNATI[^.]{0,60}/)||["niente"])[0]);

  // D. 3 giorni: in giorni, col caso del cliente
  D=JSON.parse(JSON.stringify(base));D.meta.database_generato=iso(74);
  t=rendi(D);
  /NON AGGIORNATI DA 3 GIORNI/.test(t)?ok("74 h: 'DA 3 GIORNI' (il caso che il cliente deve vedere da solo)"):ko("74 h: atteso 'DA 3 GIORNI', trovato: "+(t.match(/NON AGGIORNATI[^.]{0,60}/)||["niente"])[0]);

  // E. 27 h e 47 h: ancora ORE, mai "1 giorno". Arrotondare per DIFETTO l'eta' dei dati
  //    e' l'unico errore che questo cartello non puo' fare: a 30 h diceva "1 GIORNO".
  for (const h of [27,47]) {
    D=JSON.parse(JSON.stringify(base));D.meta.database_generato=iso(h);
    t=rendi(D);
    const m=(t.match(/NON AGGIORNATI DA [A-Z0-9 ]+/)||["niente"])[0].trim();
    new RegExp("DA "+h+" ORE").test(t)
      ?ok(h+" h: '"+m+"' (ore, non un '1 GIORNO' che sminuisce il ritardo)")
      :ko(h+" h: atteso 'DA "+h+" ORE', trovato: "+m);
  }
  // E2. 48 h: prima soglia in giorni, e mai la forma "1 giorni"
  D=JSON.parse(JSON.stringify(base));D.meta.database_generato=iso(48);
  t=rendi(D);
  /DA 2 GIORNI/.test(t)&&!/DA 1 GIORNI/.test(t)
    ?ok("48 h: passa ai giorni ('DA 2 GIORNI'), nessun '1 giorni'")
    :ko("48 h: atteso 'DA 2 GIORNI', trovato: "+(t.match(/NON AGGIORNATI DA [A-Z0-9 ]+/)||["niente"])[0]);

  // F. modo single-file: nessun header, nessun cartello e nessun crash
  D=JSON.parse(JSON.stringify(base));delete D.meta.database_generato;
  t=rendi(D);
  /NON AGGIORNATI/.test(t)?ko("single-file: cartello senza dato di freschezza"):ok("modo single-file (nessuna API): niente eta', niente crash");

  // G. il footer mostra la data del DATABASE, non quella del build — e l'ORA GIUSTA.
  //    La versione precedente cercava /2026-09-15 09:22/ nel body: forma ISO che `dtIT`
  //    non produce in nessun caso, quindi un'asserzione che non poteva corrispondere a
  //    niente. Il controllo che serviva e' un altro: il timestamp e' UTC, il cartello
  //    deve renderlo in ora di Roma. Il bug vero era esattamente qui — il notturno delle
  //    03:15 finiva a schermo come "01:15", due ore prima, nel campo che esiste per dire
  //    quando i dati sono stati aggiornati.
  //    Due istanti scelti a mano, uno per ciascun regime dell'ora legale: uno scarto
  //    "+2" scritto a mano passerebbe il primo e sbaglierebbe il secondo di un'ora,
  //    cioe' da novembre a marzo, quando il locale e' chiuso e nessuno guarda.
  for (const c of [
    {utc:"2026-09-15T09:22:09.660Z",atteso:"15/09/2026 11:22",regime:"ora legale, +2"},
    {utc:"2026-01-15T23:40:00.000Z",atteso:"16/01/2026 00:40",regime:"ora solare, +1, e il giorno gira"},
  ]) {
    D=JSON.parse(JSON.stringify(base));D.meta.database_generato=c.utc;
    const bt=rendi(D,"#bt");
    bt===c.atteso
      ?ok("footer: "+c.utc+" -> '"+bt+"' ("+c.regime+")")
      :ko("footer: da "+c.utc+" atteso '"+c.atteso+"', scritto '"+bt+"' — UTC stampato come ora nostra?");
  }

  // H. `meta.generato` non porta la Z: `build_reale.js` scrive `toISOString().slice(0,19)`.
  //    E' UTC comunque, ma senza offset lo standard dice di leggerla come ora LOCALE.
  //    Serve il caso a se' perche' una correzione sbagliata di segno (parsare e basta)
  //    passa G e sbaglia qui: il footer scriverebbe 01:15, l'ora UTC, di nuovo.
  D=JSON.parse(JSON.stringify(base));delete D.meta.database_generato;
  D.meta.generato="2026-09-18T01:15:41";
  const bt2=rendi(D,"#bt");
  bt2==="18/09/2026 03:15"
    ?ok("modo single-file: 'generato' senza Z trattato come UTC -> '"+bt2+"' (il notturno delle 3:15)")
    :ko("modo single-file: da '2026-09-18T01:15:41' (UTC senza Z) atteso '18/09/2026 03:15', scritto '"+bt2+"'");

  // I. il cartello dei dati vecchi dice la stessa ora del footer. E' l'unico punto dove
  //    il cliente legge l'orario quando qualcosa e' fermo: sbagliarlo LI' e' peggio.
  D=JSON.parse(JSON.stringify(base));D.meta.database_generato=iso(30);
  const att=rendi(D,"#bt");
  t=rendi(D);
  att&&t.toLowerCase().includes("ultimo aggiornamento del database "+att)
    ?ok("cartello a 30 h: stessa ora del footer ('"+att+"'), non due orari diversi sulla stessa pagina")
    :ko("cartello a 30 h: l'ora nel cartello non coincide col footer ('"+att+"')");

  /* ─────────── L. IL SALTO NOTTURNO NON E' UN GUASTO (regressione del 23/09) ───────────
   * Il caso che ha motivato `payload_cache.verificato`, e l'unico che la vecchia logica
   * sbagliava: il 23/09 il notturno e' girato alle 03:15 con esito ok/salto (zero fatture
   * nuove in 30 giorni), l'ultimo sync era del 22/09 alle 18:57, e alle 20:57 il cliente
   * avrebbe letto "l'aggiornamento automatico notturno non e' andato a buon fine". Falso.
   * Un cartello rosso che compare a ogni weekend e a ogni settimana di calma dei fornitori
   * e' il modo piu' efficace di garantire che nessuno lo legga la notte che conta — cioe'
   * di annullare la ragione per cui questo file esiste.
   * I dati VECCHI con il cron VIVO sono lo stato normale, non un allarme. */
  for (const c of [
    {g:50, v:2,  nota:"dati di 2 giorni, passata riuscita 2 h fa (weekend senza passive)"},
    {g:26, v:7,  nota:"esattamente il 23/09: sync di ieri sera, salto legittimo stanotte"},
    {g:400,v:10, nota:"agosto chiuso: 16 giorni senza fatture, notturno sempre vivo"},
  ]) {
    D=JSON.parse(JSON.stringify(base));
    D.meta.database_generato=iso(c.g);D.meta.database_verificato=iso(c.v);
    t=rendi(D);
    /NON AGGIORNATI/.test(t)
      ?ko("salto legittimo ("+c.nota+"): cartello di GUASTO comparso su un cron vivo — "+
          (t.match(/NON AGGIORNATI[^.]{0,60}/)||["?"])[0])
      :ok("salto legittimo: "+c.nota+" → nessun allarme");
  }

  /* M. Il guasto VERO deve continuare a passare: notturno fermo = `verificato` vecchio.
   *    E' la meta' che non si puo' perdere ammorbidendo il controllo sopra. */
  D=JSON.parse(JSON.stringify(base));
  D.meta.database_generato=iso(74);D.meta.database_verificato=iso(74);
  t=rendi(D);
  /NON AGGIORNATI DA 3 GIORNI/.test(t)
    ?ok("notturno morto da 3 giorni (verificato fermo con generato): l'avviso c'e' ancora")
    :ko("notturno morto: avviso ATTESO e non trovato — "+(t.match(/NON AGGIORNATI[^.]{0,60}/)||["niente"])[0]);

  /* N. Guasto con i due istanti DIVERSI: il cartello deve nominarli entrambi. Davanti a un
   *    cruscotto fermo la domanda operativa e' "il cron non gira, o gira e non trova
   *    fatture?": un cartello che mostra un solo orario la lascia aperta, e la risposta
   *    arriva per telefono. Qui: ultima passata riuscita 40 h fa, dati di 5 giorni. */
  D=JSON.parse(JSON.stringify(base));
  D.meta.database_generato=iso(120);D.meta.database_verificato=iso(40);
  t=rendi(D);
  /NON AGGIORNATI DA 40 ORE/.test(t)&&/ultima passata riuscita/i.test(t)&&/dati calcolati il/.test(t)
    ?ok("guasto con istanti diversi: eta' sulla passata (40 h) e cartello che nomina passata E dati")
    :ko("guasto con istanti diversi: atteso 'DA 40 ORE' + entrambi gli orari, trovato: "+
        (t.match(/NON AGGIORNATI[^.]{0,140}/)||["niente"])[0]);

  /* O. Il FOOTER resta su `generato`, sempre. Timbrare la verifica non deve poter far dire
   *    "aggiornato stanotte" a numeri di tre giorni fa: sarebbe trasformare un allarme
   *    falso (fastidioso) in un dato falso (inaccettabile). */
  D=JSON.parse(JSON.stringify(base));
  D.meta.database_generato="2026-09-22T16:57:09.806Z";D.meta.database_verificato=iso(1);
  const bt3=rendi(D,"#bt");
  bt3==="22/09/2026 18:57"
    ?ok("footer: resta l'ora dei DATI ('"+bt3+"') anche con una verifica di un'ora fa")
    :ko("footer: atteso '22/09/2026 18:57' (ora dei dati), scritto '"+bt3+"' — la verifica ha contaminato l'eta' dei numeri?");

  /* P. API vecchia / riga scritta prima della colonna: `verificato` assente. Si ricade sul
   *    comportamento precedente (soglia su `generato`) e NON si tace: in dubbio, l'avviso
   *    si mostra. Tacere in assenza del dato nuovo spegnerebbe il cartello esattamente
   *    quando non si sa se il cron e' vivo. */
  D=JSON.parse(JSON.stringify(base));D.meta.database_generato=iso(30);
  delete D.meta.database_verificato;
  t=rendi(D);
  /NON AGGIORNATI DA 30 ORE/.test(t)
    ?ok("senza 'verificato' (payload pre-23/09): fallback su 'generato', l'avviso compare")
    :ko("senza 'verificato': atteso il fallback con avviso a 30 h, trovato: "+(t.match(/NON AGGIORNATI[^.]{0,60}/)||["niente"])[0]);

  console.log(bad?"\nFRESCHEZZA FAIL":"\nFRESCHEZZA OK");process.exit(bad);
})().catch(e=>{console.error(e.stack);process.exit(1)});
