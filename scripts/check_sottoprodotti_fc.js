#!/usr/bin/env node
/* MEDUZA · check_sottoprodotti_fc.js — i sottoprodotti nel Food cost e nella scheda dell'articolo (D-232, 10/11).
 *
 *   python scripts/seed.py && node scripts/check_sottoprodotti_fc.js
 *
 * Walter: «dividere il prodotto in sottoprodotti (60 lombata, 40 polpa, e picanha) con liberta' di creare i sotto-prodotti; la polpa si usa per
 * carpacci e polpette». Qui si pretende, sulla vista vera (jsdom) con un Postgres vero (PGlite) e una pistola INVENTATA nei dati:
 *   1. nel Food cost, cercando «polpa», compare il sottoprodotto della pistola col suo costo al kg (prezzo dell'intero ÷ resa) e la sua resa;
 *   2. sceglierlo mette una riga di tipo «sot»: salvata, con il costo calcolato, e rilegge lo stesso dopo il salvataggio;
 *   3. il costo SEGUE la divisione: cambiando le rese nella scheda (o il prezzo di fattura) la riga si ricalcola; se il taglio sparisce lo dice;
 *   4. il server rifiuta una riga «sot» senza taglio e tiene la composizione leggibile nel registro;
 *   5. la scheda dell'articolo mostra il blocco «Sottoprodotti» per la pistola e NON per un prodotto qualunque.
 * Le righe sono inventate qui: non c'e' nessun dato del cliente.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");
const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));

const PIST = "PISTOLA DI MANZO SCOTTONA", FORN = "Carni Rossi Srl";

/* il payload sintetico + una fattura con la pistola a 12,00 €/kg, comprata ieri */
function htmlConPistola() {
  let html = fs.readFileSync(path.join(ROOT, "dist", "meduza-cruscotto.html"), "utf8");
  const i = html.indexOf('"acquisti":[');
  if (i < 0) throw new Error("payload sintetico senza acquisti");
  const fatt = { numero: "PROVA/1", data: "2026-08-20", idSdi: 99990001, fornitore: FORN, categoria_fornitore: "Carni", totale: 240,
    righe: [{ prodotto: "Pistola di manzo", descrizione: PIST, categoria: "Carne", sottocategoria: "Bovino", codice: "CAR-BOV-PISTOLA", categoria_fornitore: "Carni",
      unita: "kg", qty: 20, prezzo_unitario: 12, totale: 240, lotto: "L1" }] };
  return html.slice(0, i + '"acquisti":['.length) + JSON.stringify(fatt) + "," + html.slice(i + '"acquisti":['.length);
}

async function main() {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) { console.log("salto: PGlite non installato"); return; }
  if (!fs.existsSync(path.join(ROOT, "dist", "meduza-cruscotto.html"))) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return; }
  const { PGlite } = require(dirPg);
  const pg = new PGlite();
  const q = async (t, p) => { const r = await pg.query(t, p || []); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; };
  globalThis.__meduza_pg__ = { query: q, connect: async () => ({ query: q, release() {} }) };
  process.env.DATABASE_URL = "postgres://pglite/prove"; process.env.MEDUZA_TENANT = "meduza"; process.env.MEDUZA_USER = "meduza";
  const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
  process.env.MEDUZA_PASS_HASH = A.hashPassword("una-password-lunga-per-le-prove"); process.env.MEDUZA_COOKIE_SECRET = "s".repeat(48);
  const COOKIE = A.COOKIE + "=" + A.cookieEnv(A.config(process.env));
  await pg.exec(fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8"));
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza — Bisceglie')");
  const rotta = f => require(path.join(ROOT, "api", "_rotte", f));
  const chiamaA = async (H, metodo, url, corpo) => {
    let fine; const fatto = new Promise(f => { fine = f; });
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { fine(b || ""); } };
    await H({ method: metodo, url, headers: { cookie: COOKIE, "content-type": "application/json" }, body: corpo === undefined ? undefined : JSON.stringify(corpo) }, res);
    const t = await fatto; let j = null; try { j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
    return { status: res.statusCode, json: j };
  };
  const FC = (m, u, c) => chiamaA(rotta("foodcost.js"), m, u, c);
  const PB = (m, c) => chiamaA(rotta("prezzi_base.js"), m, "/api/prezzi_base", c);

  /* ---- server: la riga "sot" ---- */
  const base = { azione: "salva", prezzo: 12, iva: 10, resa: 1, resa_um: "PORZ" };
  let r = await FC("POST", "/api/foodcost", Object.assign({ nome: "Carpaccio", righe: [{ t: "sot", forn: FORN, desc: PIST, taglio: "polpa", q: 80, u: "g" }] }, base));
  const ID = r.json && r.json.distinta && r.json.distinta.id;
  ok(r.status === 200 && ID > 0 && r.json.distinta.righe[0].t === "sot" && r.json.distinta.righe[0].taglio === "polpa" && r.json.distinta.righe[0].um === "KG",
    "server: una riga «sot» (taglio di un prodotto) si salva, in kg");
  r = await FC("POST", "/api/foodcost", Object.assign({ nome: "Senza taglio", righe: [{ t: "sot", forn: FORN, desc: PIST, q: 80, u: "g" }] }, base));
  ok(r.status === 400 && /sottoprodotto/.test(r.json.errore), "server: una riga «sot» senza il nome del taglio si rifiuta (" + (r.json && r.json.errore) + ")");
  r = await FC("POST", "/api/foodcost", Object.assign({ nome: "Taglio col tab", righe: [{ t: "sot", forn: FORN, desc: PIST, taglio: "po\tlpa", q: 80, u: "g" }] }, base));
  ok(r.status === 200 && r.json.distinta.righe[0].taglio === "po lpa", "server: un tab nel nome del taglio diventa uno spazio (D-231)");
  const au = (await pg.query("SELECT campi FROM audit WHERE entita='distinta' AND azione='crea' ORDER BY id")).rows;
  ok(/polpa di PISTOLA DI MANZO SCOTTONA 80 g/.test(au[0].campi.composizione.a), "registro: la composizione si legge «polpa di PISTOLA… 80 g» (" + au[0].campi.composizione.a + ")");
  for (const d of (await FC("GET", "/api/foodcost")).json.distinte) if (d.nome !== "Carpaccio") await FC("DELETE", "/api/foodcost?id=" + d.id);

  /* ---- la vista ---- */
  const errori = [];
  const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(e.message));
  const rete = [];
  const dom = new JSDOM(htmlConPistola(), { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
        k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop;
      w.confirm = () => true; w.alert = noop;
      w.DecompressionStream = DecompressionStream; w.TextDecoder = TextDecoder;
      w.fetch = async (url, o) => {
        o = o || {}; const m = o.method || "GET"; rete.push(m + " " + url);
        let r2;
        if (/\/api\/foodcost/.test(url)) r2 = await FC(m, url.replace(/^https?:\/\/[^/]+/, ""), o.body ? JSON.parse(o.body) : undefined);
        else if (/\/api\/prezzi_base/.test(url)) r2 = await PB(m, o.body ? JSON.parse(o.body) : undefined);
        else return { ok: false, status: 404, json: async () => ({ errore: "?" }) };
        return { ok: r2.status < 400, status: r2.status, json: async () => r2.json };
      };
    } });
  await new Promise(f => dom.window.addEventListener("load", f));
  await attendi(500);
  const w = dom.window, D = w.document, M = w.MEDUZA, F = w.VIEWS._foodcost;
  const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)];
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const scrivi = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };

  ok(M.sottoprodottiAmmessi(PIST), "la pistola dei dati di prova e' divisibile");
  /* la divisione: 60% lombata, 40% polpa, scritta come fa la scheda (POST /api/prezzi_base) e portata in memoria */
  r = await PB("POST", { sottoprodotti: [{ descrizione: PIST, fornitore: FORN, tagli: [{ nome: "lombata", resa: 60 }, { nome: "polpa", resa: 40 }] }] });
  ok(r.status === 200, "(la divisione 60/40 e' scritta nel database)");
  M.sottoprodottiScritti(r.json.scritto[0]);

  /* 1. la ricerca nel Food cost */
  D.querySelector("#nav button[data-t='foodcost']").click(); await attendi(60);
  $("[data-fc='nuova']").click();
  scrivi($("#fc-nome"), "Carpaccio di pistola"); $("#fc-nome").dispatchEvent(new w.Event("change", { bubbles: true })); await attendi(60);
  scrivi($("#fc-cerca"), "polpa");
  $("#fc-cerca").dispatchEvent(new w.FocusEvent("focusin", { bubbles: true }));
  const sug = txt($("#fc-sug"));
  ok(/Sottoprodotti/.test(sug) && /polpa/.test(sug) && /PISTOLA DI MANZO SCOTTONA/.test(sug) && /40% dell/.test(sug), "cercando «polpa» compare il sottoprodotto della pistola, con la sua resa (" + sug.slice(0, 160) + ")");
  ok(/12,00/.test(sug), "...e il suo costo al kg: 60% + 40% = 100% senza calo, quindi ogni kg di taglio costa quanto un kg d'intero (12,00 €/kg), non il doppio");

  /* 2. sceglierlo mette una riga "sot", con il costo */
  $("#fc-sug .fc-opt").dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }));
  $("#fc-sug .fc-opt").click(); await attendi(60);
  let ed = F.stato().ed;
  ok(ed && ed.righe.length === 1 && ed.righe[0].t === "sot" && ed.righe[0].taglio === "polpa" && ed.righe[0].desc === PIST, "scegliendo il suggerimento nasce una riga di tipo «sot» (taglio «polpa» della pistola)");
  /* l'unita' proposta per un prezzo al kg e' il kg: 80 grammi si scrivono 0,08 kg */
  const campoR = k => $("[data-fc-in='" + k + "'][data-r='0']");   // si riprende ogni volta: il ridisegno cambia gli elementi
  ok(campoR("u") && campoR("u").value === "kg", "la riga del taglio propone il kg (e' un prezzo al kg)");
  scrivi(campoR("q"), "0,08"); campoR("q").dispatchEvent(new w.Event("change", { bubbles: true })); await attendi(1200);   // 0,08 kg = 80 g
  let c = F.calcola(F.stato().ed);
  ok(c.righe[0].problema == null && Math.abs(c.righe[0].costo - 0.96) < 1e-9, "80 g di polpa a 12,00 €/kg costano 0,96 € (" + c.righe[0].costo + (c.righe[0].problema ? " · " + c.righe[0].problema : "") + ")");
  const rigaTxt = txt($(".fc-riga[data-r='0']"));
  ok(/sottoprodotto di PISTOLA/.test(rigaTxt) && /40% dell/.test(rigaTxt), "la riga dice da dove viene: «sottoprodotto di PISTOLA…», 40% dell'intero (" + rigaTxt.slice(0, 150) + ")");
  const posts = rete.filter(x => /^POST .*foodcost/.test(x)).length;
  ok(posts >= 1, "la distinta con la riga «sot» si e' salvata da sola (" + posts + " POST)");
  const salvata = (await FC("GET", "/api/foodcost")).json.distinte.find(d => d.nome === "Carpaccio di pistola");
  ok(salvata && salvata.righe[0].t === "sot" && salvata.righe[0].taglio === "polpa", "...e nel database c'e' la riga «sot», non un prezzo scritto");

  /* 3. il costo SEGUE la divisione: con il 20% di calo (50 + 30) il kg di polpa costa 12 / 0,8 = 15,00 */
  r = await PB("POST", { sottoprodotti: [{ descrizione: PIST, fornitore: FORN, tagli: [{ nome: "lombata", resa: 50 }, { nome: "polpa", resa: 30 }] }] });
  M.sottoprodottiScritti(r.json.scritto[0]);
  c = F.calcola(F.stato().ed);
  ok(Math.abs(c.righe[0].costo - 1.2) < 1e-9, "cambiata la divisione (20% di calo) la stessa riga costa 1,20 € per 80 g: il calo lo pagano i tagli (" + c.righe[0].costo + ")");
  r = await PB("POST", { sottoprodotti: [{ descrizione: PIST, fornitore: FORN, tagli: [{ nome: "lombata", resa: 100 }] }] });
  M.sottoprodottiScritti(r.json.scritto[0]);
  c = F.calcola(F.stato().ed);
  ok(c.righe[0].costo == null && /non è più fra i sottoprodotti/.test(c.righe[0].problema || ""), "se il taglio sparisce dalla divisione la riga lo DICE e non inventa un costo (" + c.righe[0].problema + ")");

  /* 5. la scheda dell'articolo */
  r = await PB("POST", { sottoprodotti: [{ descrizione: PIST, fornitore: FORN, tagli: [{ nome: "lombata", resa: 60 }, { nome: "polpa", resa: 40 }] }] });
  M.sottoprodottiScritti(r.json.scritto[0]);
  const aperta = w.MEDUZA_APRI_ARTICOLO && w.MEDUZA_APRI_ARTICOLO({ prodotto: "Pistola di manzo", fornitore: FORN });
  await attendi(80);
  const sch = $("#mdz-scheda-art-inner") || $(".sa-pan");
  if (!aperta || !sch) { ok(false, "la scheda della pistola non si apre dai dati di prova (aperta=" + aperta + ")"); }
  else {
    ok(!!sch.querySelector(".sa-spt") && sch.querySelectorAll("[data-spt-r]").length === 2, "la scheda della pistola mostra il blocco «Sottoprodotti» con le due righe 60/40");
    ok(/lombata/.test(sch.querySelector(".sa-spt").innerHTML) && sch.querySelector("[data-spt-n]").value === "lombata" && sch.querySelector("[data-spt-p]").value === "60", "...con nome e resa scritti");
    ok(/12,00/.test(txt(sch.querySelector("[data-spt-c]"))), "...e il costo al kg del taglio accanto (12,00 €/kg)");
    const a = sch.querySelector("[data-spt-add]");
    a.click();
    ok(sch.querySelectorAll("[data-spt-r]").length === 3, "«+ Aggiungi sottoprodotto» aggiunge una riga libera (per la picanha)");
    const n3 = sch.querySelectorAll("[data-spt-n]")[2], p3 = sch.querySelectorAll("[data-spt-p]")[2];
    scrivi(n3, "picanha"); scrivi(p3, "5");
    scrivi(sch.querySelectorAll("[data-spt-p]")[0], "50");   // lombata 50 + polpa 40 + picanha 5 = 95: calo 5%
    ok(/calo 5/.test(txt(sch.querySelector("[data-spt-somma]"))), "la somma delle rese si aggiorna mentre si scrive: calo 5%");
    sch.querySelector("[data-spt-save]").click(); await attendi(150);
    const nel = (await pg.query("SELECT nome, resa FROM sottoprodotto WHERE tenant_id='meduza' AND descrizione=$1 ORDER BY ordine", [PIST])).rows.map(x => x.nome + " " + Number(x.resa)).join(", ");
    ok(nel === "lombata 50, polpa 40, picanha 5", "«Salva» scrive la divisione nel database (" + nel + ")");
    ok(M.sottoprodotti(PIST, FORN).length === 3, "...e la memoria dell'app la conosce subito");
  }
  /* un prodotto qualunque non ha il blocco */
  const altro = w.MEDUZA_APRI_ARTICOLO && w.MEDUZA_APRI_ARTICOLO({ prodotto: "Mozzarella fiordilatte", fornitore: "Caseificio Murgia" });
  await attendi(80);
  const sch2 = $("#mdz-scheda-art-inner") || $(".sa-pan");
  ok(altro && sch2 && !sch2.querySelector(".sa-spt"), "la scheda della mozzarella NON ha il blocco «Sottoprodotti»");
  ok(!errori.length, "nessun errore JavaScript" + (errori.length ? ": " + errori.slice(0, 2).join(" | ") : ""));
  w.close();
}

(async () => {
  try { await main(); } catch (e) { ok(false, "interrotto: " + (e && e.stack || e)); }
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
})();
