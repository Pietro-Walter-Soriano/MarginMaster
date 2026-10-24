/* Rende il bundle SCARICATO DALLA PRODUZIONE sul payload SERVITO DALLA PRODUZIONE.
   Non verifica il codice in repo: verifica cio' che il cliente riceve stasera. */
const fs = require("fs"), { JSDOM } = require("jsdom");
const html = fs.readFileSync("/tmp/prod.html", "utf8");
const app  = fs.readFileSync("/tmp/prod.app.js", "utf8");
const DATA = JSON.parse(fs.readFileSync("/tmp/d.json", "utf8"));
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (!c) { ko++; console.error("  FAIL " + m); } };

/* Via gli <script> del guscio: in produzione fanno il fetch e posano DATA, qui il payload
   glielo diamo noi. Lasciarli girerebbe un fetch vero verso Vercel dentro il test. */
const dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ""),
  { runScripts: "outside-only", pretendToBeVisual: true, url: "https://gestionale-meduza.vercel.app/" });
const w = dom.window;
/* jsdom non ha canvas e senza il pacchetto nativo `getContext` torna null: i quadranti
   del cruscotto morirebbero in render. Stub identico a quello di check_periodo.js. */
w.HTMLCanvasElement.prototype.getContext = () => ({
  scale() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {},
  fillText() {}, createLinearGradient: () => ({ addColorStop() {} }), fillRect() {},
  closePath() {}, save() {}, restore() {}, translate() {}, rotate() {},
  measureText: () => ({ width: 10 }), setLineDash() {},
});
/* Il bundle si aspetta un globale `DATA`: in produzione lo posa il guscio dopo il fetch.
   Qui lo mettiamo noi col payload SERVITO DALLA PRODUZIONE, prima di valutare il codice. */
w.DATA = DATA;
w.fetch = () => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, json: () => Promise.resolve(DATA) });
w.eval(app);
if (w.MEDUZA_RENDER) w.MEDUZA_RENDER(DATA);

const D = w.document, txt = s => (D.querySelector(s) || {}).textContent || "";
const sezioni = [...D.querySelectorAll("#nav button:not([disabled])")].map(b => b.textContent.trim());
console.log("  sezioni attive online:", sezioni.join(" · "));

// 1 · la tendina calendario c'e' in OGNI sezione attiva
for (const s of sezioni) {
  const b = [...D.querySelectorAll("#nav button")].find(x => x.textContent.trim() === s);
  b.click();
  ok(!!D.querySelector("#d-da") && !!D.querySelector("#d-a") && !!D.querySelector("#d-go"),
    "sezione '" + s + "': manca la tendina da:/a: IN PRODUZIONE");
}
// 2 · il filtro morde davvero: marzo 2026 sugli acquisti
[...D.querySelectorAll("#nav button")].find(x => /Acquisti/i.test(x.textContent)).click();
D.querySelector("#d-da").value = "2026-03-01";
D.querySelector("#d-a").value  = "2026-03-31";
D.querySelector("#d-go").click();
const atteso = DATA.acquisti.filter(f => f.data >= "2026-03-01" && f.data <= "2026-03-31")
  .reduce((t, f) => t + f.totale, 0);
const vis = D.body.textContent.replace(/\u00a0/g, " ");
const trovato = new RegExp(Math.round(atteso).toLocaleString("it-IT").replace(/\./g, "\\.")).test(vis);
ok(trovato, "il totale di marzo 2026 (" + Math.round(atteso).toLocaleString("it-IT") + " \u20ac) non compare a schermo");
console.log("  marzo 2026 atteso dai dati veri:", Math.round(atteso).toLocaleString("it-IT"), "\u20ac \u2192", trovato ? "a schermo" : "ASSENTE");

// 3 · Alert: struttura nuova e nessun dato perso
[...D.querySelectorAll("#nav button")].find(x => /Alert/i.test(x.textContent)).click();
const righe = D.querySelectorAll("section.on tr").length;
const barre = D.querySelectorAll("section.on #al-var tbody td").length;   // D-116: niente barre, l'impatto e' in euro nella tabella
const det   = D.querySelectorAll("section.on details").length;
const nAlert = (DATA.alert_prezzi || []).length;
ok(det >= 2, "Alert: i due <details> richiudibili non ci sono (trovati " + det + ")");
ok(barre > 0, "Alert: manca la tabella delle variazioni di prezzo con l'impatto in euro");
ok(righe > 20, "Alert: troppe poche righe a schermo (" + righe + ")");
ok(/aumenti di prezzo che valgono/i.test(D.querySelector("section.on").textContent), "Alert: manca il blocco dei primi aumenti per impatto");
console.log("  Alert online: " + nAlert + " variazioni nel payload, " + righe + " righe a schermo, " + barre + " barre, " + det + " <details>");

// 4 · le viste con finestra propria lo DICHIARANO
let dich = 0;
for (const s of sezioni) {
  const b = [...D.querySelectorAll("#nav button")].find(x => x.textContent.trim() === s);
  b.click();
  if (/non si applica a questa sezione/i.test(D.querySelector("section.on").textContent)) dich++;
}
console.log("  sezioni che dichiarano una finestra propria:", dich);

// 5 · niente crash silenziosi
ok(!/NaN|undefined|Invalid Date/.test(D.body.textContent), "a schermo compare NaN/undefined/Invalid Date");
console.log(ko ? "\n  PRODUZIONE KO — " + ko + "/" + n : "\n  PRODUZIONE OK — " + n + " asserzioni sul sito vero");
process.exit(ko ? 1 : 0);
