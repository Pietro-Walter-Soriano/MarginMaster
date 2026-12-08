/* python scripts/seed.py; node scripts/check_dipendenti.js — niente dati o DB di produzione. */
"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), http = require("node:http");
const { JSDOM, VirtualConsole } = require("jsdom");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js"), AUD = require("../api/_lib/audit.js");
const handler = require("../api/_rotte/dipendenti.js"), P = require("../api/_lib/permessi.js");
const BLOCCO = 1048576, date = x => Date.parse(x + "T00:00:00Z") / 86400000;
const persone = [], file = [], blocchi = [], turni = [], audit = [], query = [];
const sequenza = xs => Math.max(0, ...xs.map(x => Number(x.id))) + 1;
const personaBase = { nome: "Anna", cognome: "Prova", attivo: true, qualifica: "Cuoca", reparto: "Cucina", mansioni: "Preparare <impasti>", email: "anna@example.test" };
const fd = (p, id, versione) => {
  const [tenant_id,nome,cognome,email,telefono,reparto,qualifica,mansioni,assunto_il,attivo] = p;
  return { tenant_id,id,nome,cognome,email,telefono,reparto,qualifica,mansioni,assunto_il,attivo,versione };
};
function cancellaFile(f) { if (!f) return; file.splice(file.indexOf(f), 1); for (let i = blocchi.length - 1; i >= 0; i--) if (blocchi[i].tenant_id === f.tenant_id && blocchi[i].file_id === f.id) blocchi.splice(i, 1); }
const db = { async query(sql, p) {
  sql = sql.replace(/\s+/g, " "); query.push(sql);
  const [tenant_id,v,w,x,y,z] = p;
  assert.ok(sql.includes("tenant_id"));
  const locali = l => l.filter(o => o.tenant_id === tenant_id);
  const tP = () => locali(persone), tF = () => locali(file), tT = () => locali(turni);
  const dp = o => ({ ...o, tenant_id: undefined });
  let rows = [];
  if (sql.startsWith("SELECT id,nome,cognome")) rows = tP().map(dp);
  else if (sql.startsWith("SELECT attivo,versione")) rows = tP().filter(o => o.id === v);
  else if (sql.startsWith("INSERT INTO dipendente (")) { const o = fd(p, sequenza(persone), 1); persone.push(o); rows = [dp(o)]; }
  else if (sql.startsWith("UPDATE dipendente SET nome=")) { const o = tP().find(o => o.id === p[10] && o.versione === p[11]); if (o) { Object.assign(o, fd(p, o.id, o.versione + 1)); rows = [dp(o)]; } }
  else if (sql.startsWith("SELECT 1 FROM dipendente_turno")) rows = tT().filter(o => { const delta = date(o.giorno) - date(w); return o.dipendente_id === v && o.id !== z && Math.abs(delta) <= 1 && delta * 1440 + o.inizio < y && delta * 1440 + o.fine > x; });
  else if (sql.startsWith("INSERT INTO dipendente_turno")) { const o = { tenant_id, id: sequenza(turni), dipendente_id: v, giorno: w, inizio: x, fine: y, reparto: z, versione: 1 }; turni.push(o); rows = [{ id: o.id }]; }
  else if (sql.startsWith("UPDATE dipendente_turno")) { const o = tT().find(o => o.dipendente_id === v && o.giorno === w && o.id === p[6] && o.versione === p[7]); if (o) { Object.assign(o, { inizio: x, fine: y, reparto: z, versione: o.versione + 1 }); rows = [{ id: o.id }]; } }
  else if (sql.startsWith("DELETE FROM dipendente_turno")) { const o = tT().find(o => o.dipendente_id === v && o.giorno === w && o.id === x && o.versione === y); if (o) { turni.splice(turni.indexOf(o), 1); rows = [{ id: o.id }]; } }
  else if (sql.startsWith("SELECT id,dipendente_id,giorno")) rows = tT().filter(o => date(o.giorno) >= date(v) && date(o.giorno) < date(v) + 7).map(dp);
  else if (sql.startsWith("SELECT count(*)::int AS n,coalesce(sum(dimensione)")) { const fs = tF().filter(o => o.dipendente_id === v); rows = [{ n: fs.length, byte: fs.reduce((a,o) => a + o.dimensione, 0) }]; }
  else if (sql.startsWith("INSERT INTO dipendente_file (")) { const o = { tenant_id, id: sequenza(file), dipendente_id: v, tipo: w, nome: x, mime: y, periodo: z, dimensione: p[6], ricevuti: 0 }; file.push(o); rows = [{ id: o.id }]; }
  else if (sql.startsWith("SELECT dimensione,ricevuti,mime")) rows = tF().filter(o => o.dipendente_id === v && o.id === w);
  else if (sql.startsWith("INSERT INTO dipendente_file_blocco")) blocchi.push({ tenant_id, file_id: v, posizione: w, contenuto: x });
  else if (sql.startsWith("UPDATE dipendente_file SET ricevuti")) tF().find(o => o.id === v).ricevuti = w;
  else if (sql.startsWith("DELETE FROM dipendente_file WHERE") && !sql.includes("interval")) cancellaFile(tF().find(o => o.id === w && o.dipendente_id === v));
  else if (sql.startsWith("DELETE FROM dipendente_file WHERE")) { /* nessuna bozza scaduta nella fixture */ }
  else if (sql.startsWith("SELECT id,tipo,nome,mime")) rows = tF().filter(o => o.dipendente_id === v && o.ricevuti === o.dimensione).map(o => ({ id: o.id, tipo: o.tipo, nome: o.nome, mime: o.mime, periodo: o.periodo, dimensione: o.dimensione }));
  else if (sql.startsWith("SELECT nome,mime,dimensione")) rows = tF().filter(o => o.id === v && o.ricevuti === o.dimensione);
  else if (sql.startsWith("SELECT contenuto")) rows = locali(blocchi).filter(o => o.file_id === v && o.posizione === w);
  else assert.fail("SQL inatteso: " + sql);
  return { rows };
} };
A.config = () => ({});
A.accesso = async req => req.headers["x-test-ruolo"] ? { sess: { locale: req.headers["x-test-locale"] || "alfa", livello: Number(req.headers["x-test-ruolo"]), fonte: req.headers["x-test-fonte"], utente: "test", permessi: { accessi: true } } } : { codice: 401, errore: "Non autenticato" };
DB.pool = () => db; DB.transazione = (p, fn) => fn(p);
AUD.scrivi = async (_p, locale, _s, a) => audit.push({ locale, ...a });

const srv = http.createServer((req, res) => { handler(req, res).catch(e => { console.error(e); res.destroy(); }); });
const DOM_ERR = [];
const pausa = ms => new Promise(r => setTimeout(r, ms));
async function attendi(fn) { for (let i = 0; i < 100; i++) { const ok = fn(); if (ok) return ok; await pausa(15); } assert.fail("Aggiornamento UI non arrivato"); }

(async () => {
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  const indirizzo = `http://127.0.0.1:${srv.address().port}/api/dipendenti`;
  // I test consumano solo alcuni corpi: non riusare connessioni inattive tra HTTP e JSDOM.
  const chiama = (q = "", c, h = {}, metodo) => fetch(indirizzo + q, { method: metodo || (c ? "POST" : "GET"), headers: { connection: "close", "content-type": "application/json", "x-test-ruolo": "1", ...h }, body: c ? JSON.stringify(c) : undefined });
  for (const h of [{ "x-test-ruolo": "" }, { "x-test-ruolo": "2" }, { "x-test-ruolo": "3" }, { "x-test-fonte": "chat" }, { "sec-fetch-site": "cross-site" }]) {
    const status = h["x-test-ruolo"] === "" ? 401 : 403;
    for (const q of ["", "?file=1", "?scarica=1", "?settimana=2026-12-07"]) assert.equal((await chiama(q, null, h)).status, status);
    assert.equal((await chiama("", { azione: "persona", ...personaBase }, h)).status, status);
    assert.equal((await chiama("?scarica=1", null, h, "HEAD")).status, status);
  }
  assert.equal(query.length, 0, "i non amministratori non interrogano il DB del modulo");
  const aggiungi = { azione: "persona", ...personaBase };
  assert.equal((await chiama("", { ...aggiungi, assunto_il: "2026-02-30" })).status, 400);
  const { persona: anna } = await (await chiama("", aggiungi)).json();
  assert.equal(anna.qualifica, "Cuoca");
  assert.deepEqual(await (await chiama("", null, { "x-test-locale": "beta" })).json(), { persone: [] });
  const contesto = { azione: "turno", dipendente: anna.id, reparto: "Cucina", giorno: "2026-12-07", inizio: "21:30", fine: "01:15" };
  const { id: turno } = await (await chiama("", contesto)).json();
  assert.ok(turno);
  assert.equal((await chiama("", { ...contesto, giorno: "2026-12-08", inizio: "00:30", fine: "02:00" })).status, 409);
  assert.equal((await chiama("", { ...contesto, giorno: "2026-12-08", inizio: "01:15", fine: "02:00" })).status, 200);
  assert.equal((await chiama("?settimana=2026-12-08")).status, 400);
  const { turni: ts } = await (await chiama("?settimana=2026-12-07")).json();
  assert.equal(ts[0].fine - ts[0].inizio, 225);
  assert.equal((await chiama("", { ...contesto, id: turno, versione: 1, fine: "00:30" })).status, 200);
  assert.equal((await chiama("", { ...contesto, azione: "turno-elimina", id: turno, versione: 1 })).status, 409);
  assert.equal((await chiama("", { ...contesto, azione: "turno-elimina", id: turno, versione: 2 })).status, 200);
  assert.equal((await chiama("", { ...contesto, azione: "turno-elimina", giorno: ts[1].giorno, id: ts[1].id, versione: 1 })).status, 200);
  assert.equal((await chiama("", { ...aggiungi, id: anna.id, versione: 1, attivo: false })).status, 200);
  assert.equal((await chiama("", contesto)).status, 409, "non si aggiungono turni a persone archiviate");
  assert.equal((await chiama("", { ...aggiungi, id: anna.id, versione: 1 })).status, 409, "versione superata");
  assert.equal((await chiama("", { ...aggiungi, id: anna.id, versione: 2 })).status, 200);

  const b = Buffer.from("%PDF-1.7\nFinto cedolino"), dati = { azione: "file-inizia", dipendente: anna.id, nome: "Cedolino riservato.pdf", tipo: "busta_paga", periodo: "2026-12", mime: "application/pdf", dimensione: b.length };
  assert.equal((await chiama("", { ...dati, periodo: "2026-99" })).status, 400);
  assert.equal((await chiama("", { ...dati, dimensione: 3 * BLOCCO + 1 })).status, 413);
  const { id } = await (await chiama("", dati)).json();
  assert.equal((await chiama("?scarica=" + id)).status, 404);
  const blocco = { azione: "file-blocco", dipendente: anna.id, id, posizione: 0, base64: b.toString("base64") };
  assert.equal((await chiama("", { ...blocco, posizione: 1 })).status, 409);
  assert.equal((await chiama("", { ...blocco, base64: Buffer.alloc(b.length).toString("base64") })).status, 415);
  assert.equal((await (await chiama("", blocco)).json()).completo, true);
  assert.equal((await chiama("", { ...blocco, azione: "file-elimina", soloBozza: true })).status, 200);
  assert.equal((await chiama("?file=" + anna.id).then(r => r.json())).file[0].periodo, "2026-12");
  const pdf = await chiama("?scarica=" + id);
  assert.equal(pdf.status, 200); assert.match(pdf.headers.get("cache-control"), /no-store/); assert.match(pdf.headers.get("content-disposition"), /^attachment/);
  assert.deepEqual(Buffer.from(await pdf.arrayBuffer()), b);
  assert.equal((await chiama("?scarica=" + id, null, { "x-test-locale": "beta" })).status, 404);

  const video = Buffer.alloc(BLOCCO + 27, 108); video.write("ftyp", 4); video.fill(50, BLOCCO);
  const { id: vid } = await (await chiama("", { ...dati, nome: "Video.mp4", tipo: "video", mime: "video/mp4", dimensione: video.length })).json();
  for (let posizione = 0; posizione < video.length; posizione += BLOCCO) {
    const r = await chiama("", { ...blocco, id: vid, posizione, base64: video.subarray(posizione, posizione + BLOCCO).toString("base64") });
    assert.equal(r.status, 200, await r.text());
  }
  const parz = await chiama("?scarica=" + vid, null, { Range: `bytes=${BLOCCO - 3}-${BLOCCO + 5}` });
  assert.equal(parz.status, 206); assert.equal(parz.headers.get("content-length"), "9");
  assert.deepEqual(Buffer.from(await parz.arrayBuffer()), video.subarray(BLOCCO - 3, BLOCCO + 6));
  const errRange = await chiama("?scarica=" + vid, null, { Range: "bytes=98765432-" });
  assert.equal(errRange.status, 416); assert.equal(errRange.headers.get("content-range"), "bytes */" + video.length);
  assert.doesNotMatch(JSON.stringify(audit), /Cedolino|Video\.mp4|anna@|impasti/i);

  const html = fs.readFileSync(path.join(__dirname, "../dist/meduza-cruscotto.html"), "utf8"), vc = new VirtualConsole();
  vc.on("jsdomError", e => DOM_ERR.push(e.message));
  const browser = livello => new JSDOM(html, { url: "https://meduza.test/", virtualConsole: vc, runScripts: "dangerously", pretendToBeVisual: true,
    beforeParse(w) { w.MEDUZA_SESSIONE = { livello, permessi: P.effettivi(livello, {}), nascoste: [] }; w.scrollTo = () => {}; w.confirm = () => true;
      w.requestAnimationFrame = cb => w.setTimeout(() => cb(w.performance.now()), 16); w.cancelAnimationFrame = id => w.clearTimeout(id);
      w.sessionStorage.setItem("mdz-tab", livello === 1 ? "dipendenti" : "servizio");
      // Gli altri moduli non fanno parte di questa fixture e non devono ridisegnare la pagina a test chiuso.
      w.fetch = (url, opt) => String(url).split("?")[0] === "/api/dipendenti" ? chiama(String(url).slice("/api/dipendenti".length), opt?.body && JSON.parse(opt.body), { "x-test-ruolo": String(livello) })
        : new Promise(() => {}); } });
  for (const lv of [2, 3, 1]) {
    const dom = browser(lv), w = dom.window, d = w.document;
    try {
      await attendi(() => w.MEDUZA_NAV);
      assert.equal(!!d.querySelector("#nav [data-t='dipendenti']"), lv === 1);
      w.MEDUZA_NAV("dipendenti");
      if (lv !== 1) { assert.equal(d.getElementById("dip-root"), null); continue; }
      await attendi(() => {
        const errore = d.getElementById("dip-errore")?.textContent;
        assert.ok(!errore, errore);
        assert.deepEqual(DOM_ERR, []);
        return d.querySelector(".dip-persona");
      });
      assert.ok(d.querySelector(".dip-persona").textContent.includes("Preparare <impasti>"));
      d.querySelector("[data-dip='apri-file']").click();
      await attendi(() => d.querySelector(".dip-files"));
      assert.equal(d.querySelectorAll(".dip-files a[download]").length, 2);
      d.querySelector("[data-tab='turni']").click();
      await attendi(() => d.querySelector(".dip-turni"));
      assert.equal(d.querySelectorAll(".dip-turni th[scope='col']").length, 9);
      d.querySelector("[data-dip='nuovo-turno']").click();
      const form = d.querySelector("[data-dip-form='turno']");
      form.elements.inizio.value = "11:00"; form.elements.fine.value = "13:30";
      w.MEDUZA_RENDER_TIENI();
      assert.equal(d.querySelector("[data-dip-form='turno']"), form, "un aggiornamento generale non svuota il modulo in uso");
      form.requestSubmit();
      await attendi(() => d.querySelector(".dip-turno")?.textContent.includes("11:00–13:30"));
      assert.match(d.querySelector(".dip-turni").textContent, /2 h 30 m/);
      w.MEDUZA_NAV("servizio");
      assert.equal(d.getElementById("dip-root"), null, "la scheda riservata viene rimossa dal DOM quando si esce");
    } finally { w.close(); }
  }
  assert.deepEqual(DOM_ERR, []);
  console.log("DIPENDENTI OK — anagrafiche, solo livello 1, locali isolati, file privati e turni anche notturni");
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => srv.close());