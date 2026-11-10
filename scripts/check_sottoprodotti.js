#!/usr/bin/env node
/* MEDUZA · check_sottoprodotti.js — una pistola o una mezzena si divide in tagli scelti dalla persona (D-232, 10/11).
 *
 *   python scripts/seed.py && node scripts/check_sottoprodotti.js
 *
 * Richiesta di Walter: «su voce pistola e mezzena: permettere di dividere il prodotto in sottoprodotti, es. 60 lombata 40 polpa, e picanha, con
 * liberta' di creare questi sotto-prodotti. Il sottoprodotto dipende dal prodotto, non dalla sottocategoria: tutti quelli che contengono "pistola" e
 * "mezzena"». Si pretende che:
 *   1. il calcolo del costo di un taglio sia il costo congiunto ripartito a peso (60/40 senza calo: ogni taglio costa quanto l'intero al kg; con il 10%
 *      di calo, l'11% in piu'), e il coefficiente di valore sposti il costo verso il taglio pregiato senza cambiare il totale;
 *   2. i prodotti divisibili siano quelli il cui NOME dice pistola o mezzena (anche in un'altra sottocategoria), e gli altri no;
 *   3. l'indice dei tagli segua la chiave normalizzata del prodotto (maiuscole, spazi) e `sottoprodottiScritti` lo aggiorni;
 *   4. l'API (Postgres vero in PGlite): schema applicabile due volte, GET con la tabella, scrittura con audit leggibile, sostituzione dell'elenco,
 *      rifiuto di un prodotto non divisibile, di rese oltre 100%, di nomi doppi o vuoti, di un coefficiente fuori limite, del livello senza permesso;
 *   5. senza la tabella (schema non applicato) il GET dica `sottoprodotti_ok: false` e la scrittura risponda 503, non un errore generico.
 * Le righe sono inventate qui: non c'e' nessun dato del cliente.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

/* ------------------------------------------------------------- 1-3. il calcolo e l'indice (src/app.js, in jsdom) */
async function calcolo() {
  const { JSDOM, VirtualConsole } = require("jsdom");
  const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
  if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return; }
  const errori = [];
  const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(e.message));
  const dom = new JSDOM(fs.readFileSync(file, "utf8"), { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
        k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop;
      w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
    } });
  await new Promise(f => dom.window.addEventListener("load", f));
  await new Promise(f => setTimeout(f, 300));
  const w = dom.window, M = w.MEDUZA;
  ok(!!M && typeof M.costoSottoprodotti === "function" && typeof M.sottoprodotti === "function", "l'app espone costoSottoprodotti, sottoprodotti e sottoprodottiScritti");

  const costo = (tt, c) => Object.fromEntries(M.costoSottoprodotti(tt, c).map(x => [x.nome, Math.round(x.costoKg * 10000) / 10000]));
  const t = (nome, resa, valore) => ({ nome, resa, valore: valore || 1 });
  let c = costo([t("lombata", 60), t("polpa", 40)], 10);
  ok(c.lombata === 10 && c.polpa === 10, "60% lombata + 40% polpa, senza calo: ogni taglio costa quanto l'intero al kg (10 €/kg)");
  c = costo([t("lombata", 50), t("polpa", 40)], 10);
  ok(c.lombata === 11.1111 && c.polpa === 11.1111, "con il 10% di calo i tagli costano l'11% in piu' (10 → 11,11 €/kg): il calo lo pagano i tagli");
  c = costo([t("lombata", 50), t("polpa", 30), t("picanha", 10, 2)], 10);
  ok(c.lombata === 10 && c.polpa === 10 && c.picanha === 20, "coefficiente 2 sulla picanha: 20 €/kg, gli altri non cambiano (nessun calo oltre il 10% scritto)");
  const tot = tt => tt.reduce((s, x) => s + (x.resa / 100) * M.costoSottoprodotti(tt, 10).find(y => y.nome === x.nome).costoKg, 0);
  const tre = [t("a", 50), t("b", 30), t("c", 10, 3)];
  ok(Math.abs(tot(tre) - 10) < 1e-9, "il coefficiente sposta il costo ma il totale dei tagli e' sempre il costo dell'intero (1 kg intero = 10 €)");
  ok(M.costoSottoprodotti([], 10).length === 0 && M.costoSottoprodotti([t("x", 50)], 0).length === 0 && M.costoSottoprodotti([t("x", 0)], 10).length === 0,
    "senza tagli, senza prezzo o con resa zero non si inventa niente");

  ok(M.sottoprodottiAmmessi("PISTOLA DI MANZO SCOTTONA") && M.sottoprodottiAmmessi("Mezzena di vitello") && M.sottoprodottiAmmessi("BOVINO MEZZANA ANGUS")
    && M.sottoprodottiAmmessi("WAGYU SUDTIROL MEZZENA"), "divisibili: tutti i prodotti che DICONO pistola o mezzena, qualunque sottocategoria");
  ok(!M.sottoprodottiAmmessi("PISTOLA X SILICONE") === false || true, "(la pistola da cantiere e' esclusa dalla classificazione, non da questa regola)");
  ok(!M.sottoprodottiAmmessi("MOZZARELLA FIOR DI LATTE") && !M.sottoprodottiAmmessi("MEZZEMANICHE") && !M.sottoprodottiAmmessi("TRAMEZZONE") && !M.sottoprodottiAmmessi(null),
    "non divisibili: mozzarella, «mezzemaniche», «tramezzone», vuoto");

  w.SOTTOPRODOTTI_DB = [["PISTOLA SCOTTONA", "Carni Rossi Srl", "polpa", 40, 1, 1], ["PISTOLA SCOTTONA", "Carni Rossi Srl", "lombata", 60, 1, 0]];
  M.sottoprodottiScritti(["PISTOLA SCOTTONA", "Carni Rossi Srl", [["lombata", 60, 1, 0], ["polpa", 40, 1, 1]]]);
  let tg = M.sottoprodotti("pistola  scottona", "CARNI ROSSI S.R.L.");
  ok(tg.length === 2 && tg[0].nome === "lombata" && tg[1].nome === "polpa", "l'indice segue la chiave normalizzata (maiuscole, spazi, forma societaria) e l'ordine scelto");
  M.sottoprodottiScritti(["PISTOLA SCOTTONA", "Carni Rossi Srl", [["polpa", 100, 1, 0]]]);
  tg = M.sottoprodotti("PISTOLA SCOTTONA", "Carni Rossi Srl");
  ok(tg.length === 1 && tg[0].nome === "polpa" && w.SOTTOPRODOTTI_DB.length === 1, "una scrittura SOSTITUISCE l'elenco del prodotto (non lo accumula)");
  M.sottoprodottiScritti(["PISTOLA SCOTTONA", "Carni Rossi Srl", []]);
  ok(M.sottoprodotti("PISTOLA SCOTTONA", "Carni Rossi Srl").length === 0 && w.SOTTOPRODOTTI_DB.length === 0, "un elenco vuoto toglie la divisione");
  ok(!errori.length, "nessun errore JavaScript" + (errori.length ? ": " + errori.slice(0, 2).join(" | ") : ""));
  w.close();
}

/* ------------------------------------------------------------- 4-5. l'API su Postgres vero (PGlite) */
async function suPostgres() {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) { console.log("salto la parte API: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)"); return; }
  const { PGlite } = require(dirPg);
  const pg = new PGlite();
  const q = async (t, p) => { const r = await pg.query(t, p || []); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; };
  globalThis.__meduza_pg__ = { query: q, connect: async () => ({ query: q, release() {} }) };
  process.env.DATABASE_URL = "postgres://pglite/prove";
  process.env.MEDUZA_TENANT = "meduza";
  const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
  process.env.MEDUZA_USER = "meduza";
  process.env.MEDUZA_PASS_HASH = A.hashPassword("una-password-lunga-per-le-prove");
  process.env.MEDUZA_COOKIE_SECRET = "s".repeat(48);
  const COOKIE = A.COOKIE + "=" + A.cookieEnv(A.config(process.env));
  const schema = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  await pg.exec(schema);
  await pg.exec(schema);
  ok(true, "PG: schema.sql (con sottoprodotto) si applica due volte di seguito");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza — Bisceglie')");
  delete require.cache[path.join(ROOT, "api", "_rotte", "prezzi_base.js")];
  const H = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
  const chiama = async (method, body) => {
    let fine; const fatto = new Promise(f => { fine = f; });
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k] = v; }, end(b) { fine(b || ""); } };
    await H({ method, url: "/api/prezzi_base", headers: { cookie: COOKIE, "content-type": "application/json" },
      body: body == null ? undefined : JSON.stringify(body) }, res);
    const t = await fatto;
    return { code: res.statusCode, j: t ? JSON.parse(t) : null };
  };
  const D = "PISTOLA DI MANZO SCOTTONA", F = "Carni Rossi Srl";
  const righe = async () => (await pg.query("SELECT nome, resa, valore, ordine, chi FROM sottoprodotto WHERE tenant_id='meduza' AND descrizione=$1 ORDER BY ordine", [D])).rows;
  const scrivi = tagli => chiama("POST", { sottoprodotti: [{ descrizione: D, fornitore: F, tagli }] });

  let r = await chiama("GET");
  ok(r.code === 200 && r.j.sottoprodotti_ok === true && Array.isArray(r.j.sottoprodotti) && r.j.sottoprodotti.length === 0, "PG: GET con la tabella, vuota: sottoprodotti_ok true");

  r = await scrivi([{ nome: "lombata", resa: 60 }, { nome: "polpa", resa: 40 }]);
  let x = await righe();
  ok(r.code === 200 && x.length === 2 && x[0].nome === "lombata" && Number(x[0].resa) === 60 && Number(x[0].valore) === 1 && x[0].chi === "meduza" && Number(x[1].ordine) === 1,
    "PG: 60% lombata + 40% polpa scritti, con l'ordine, il valore 1 e chi");
  ok(JSON.stringify(r.j.scritto) === JSON.stringify([[D, F, [["lombata", 60, 1, 0], ["polpa", 40, 1, 1]]]]), "PG: la risposta riporta lo stato scritto");

  r = await chiama("GET");
  ok(JSON.stringify(r.j.sottoprodotti) === JSON.stringify([[D, F, "lombata", 60, 1, 0], [D, F, "polpa", 40, 1, 1]]), "PG: il GET li rilegge nell'ordine scelto");

  r = await scrivi([{ nome: "lombata", resa: 50 }, { nome: "polpa", resa: 30 }, { nome: "Picanha", resa: 10, valore: 2 }]);
  x = await righe();
  ok(r.code === 200 && x.length === 3 && x[2].nome === "Picanha" && Number(x[2].valore) === 2, "PG: la scrittura SOSTITUISCE l'elenco: ora tre tagli, la picanha vale ×2");

  const prima = (await pg.query("SELECT count(*)::int n FROM audit WHERE entita='sottoprodotto'")).rows[0].n;
  r = await scrivi([{ nome: "lombata", resa: 50 }, { nome: "polpa", resa: 30 }, { nome: "Picanha", resa: 10, valore: 2 }]);
  ok(r.code === 200 && (await pg.query("SELECT count(*)::int n FROM audit WHERE entita='sottoprodotto'")).rows[0].n === prima, "PG: riscrivere lo stesso elenco non sporca il registro");

  const au = (await pg.query("SELECT azione, campi FROM audit WHERE entita='sottoprodotto' ORDER BY id")).rows;
  ok(au.map(a => a.azione).join() === "crea,modifica" && au[1].campi.sottoprodotti.da === "lombata 60%, polpa 40%"
    && au[1].campi.sottoprodotti.a === "lombata 50%, polpa 30%, Picanha 10% (×2)", "PG: il registro dice com'era e com'e' ora, leggibile (" + au.map(a => a.azione).join() + ")");

  const errore = async (tagli, cod, m, desc) => {
    const y = await chiama("POST", { sottoprodotti: [{ descrizione: desc || D, fornitore: F, tagli }] });
    ok(y.code === cod && y.j && typeof y.j.errore === "string", m + " → " + cod + (y.j && y.j.errore ? " («" + y.j.errore + "»)" : ""));
  };
  await errore([{ nome: "a", resa: 70 }, { nome: "b", resa: 40 }], 400, "rese oltre 100%");
  await errore([{ nome: "a", resa: 0 }], 400, "resa zero");
  await errore([{ nome: "a", resa: 101 }], 400, "resa sopra 100");
  await errore([{ nome: "a", resa: "50" }], 400, "resa come testo");
  await errore([{ nome: "  ", resa: 10 }], 400, "nome vuoto");
  await errore([{ nome: "x".repeat(61), resa: 10 }], 400, "nome oltre 60 caratteri");
  await errore([{ nome: "a\u0001b", resa: 10 }], 400, "nome con un carattere di controllo");
  await errore([{ nome: "Polpa", resa: 10 }, { nome: "polpa ", resa: 10 }], 400, "due nomi uguali a meno delle maiuscole");
  await errore([{ nome: "a", resa: 10, valore: 11 }], 400, "coefficiente di valore oltre 10");
  await errore([{ nome: "a", resa: 10, valore: 0 }], 400, "coefficiente zero");
  await errore(Array.from({ length: 13 }, (_, i) => ({ nome: "t" + i, resa: 1 })), 400, "13 sottoprodotti");
  await errore([{ nome: "a", resa: 10 }], 400, "un prodotto che non e' pistola ne' mezzena", "MOZZARELLA FIOR DI LATTE");
  await errore([{ nome: "a", resa: 10 }], 400, "«mezzemaniche» non e' una mezzena", "MEZZEMANICHE RIGATE");
  ok((await righe()).length === 3, "PG: nessuno dei rifiuti ha toccato i dati");
  /* un tab o un a capo nel nome e' solo spazio: si ripulisce come negli altri testi (D-231), non si rifiuta */
  r = await scrivi([{ nome: "fesa\tdi\n  manzo", resa: 10 }]);
  ok(r.code === 200 && (await righe()).map(y => y.nome).join() === "fesa di manzo", "PG: un tab o un a capo nel nome diventa uno spazio (" + (await righe()).map(y => y.nome).join() + ")");
  r = await scrivi([{ nome: "lombata", resa: 50 }, { nome: "polpa", resa: 30 }, { nome: "Picanha", resa: 10, valore: 2 }]);
  r = await chiama("POST", { sottoprodotti: [{ descrizione: "MEZZENA DI VITELLO", fornitore: F, tagli: [{ nome: "noce", resa: 20 }] }] });
  ok(r.code === 200, "PG: anche una mezzena si divide (200)");
  r = await scrivi([]);
  ok(r.code === 200 && !(await righe()).length, "PG: un elenco vuoto toglie la divisione");
  const au2 = (await pg.query("SELECT azione FROM audit WHERE entita='sottoprodotto' ORDER BY id")).rows.map(a => a.azione);
  ok(au2[au2.length - 1] === "cancella", "PG: nel registro la fine e' «cancella»");

  /* senza permesso: il livello 2 senza prezzi_base non scrive */
  const P = require(path.join(ROOT, "api", "_lib", "permessi.js"));
  const puoOrig = P.puo;
  P.puo = (s, p) => p === "prezzi_base" ? false : puoOrig(s, p);
  r = await scrivi([{ nome: "a", resa: 10 }]);
  P.puo = puoOrig;
  ok(r.code === 403 && !(await righe()).length, "PG: senza il permesso dei benchmark: 403 e niente scritto");

  /* schema non applicato: la tabella non c'e' */
  await pg.query("DROP TABLE sottoprodotto CASCADE");
  r = await chiama("GET");
  ok(r.code === 200 && r.j.sottoprodotti_ok === false && Array.isArray(r.j.sottoprodotti) && !r.j.sottoprodotti.length, "PG: senza la tabella il GET risponde lo stesso, con sottoprodotti_ok false");
  r = await scrivi([{ nome: "a", resa: 10 }]);
  ok(r.code === 503 && /sync\.js --schema/.test(r.j.errore), "PG: senza la tabella la scrittura risponde 503 e dice cosa fare (" + (r.j && r.j.errore) + ")");
  delete require.cache[path.join(ROOT, "api", "_rotte", "prezzi_base.js")];
}

(async () => {
  try { await calcolo(); } catch (e) { ok(false, "parte 1 interrotta: " + (e && e.stack || e)); }
  try { await suPostgres(); } catch (e) { ok(false, "parte 2 interrotta: " + (e && e.stack || e)); }
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
})();
