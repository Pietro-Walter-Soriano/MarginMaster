/* Verifica a calcolo gli invarianti geometrici dei quadranti.
   Le collisioni testo/lancetta sono bug di layout: qui si dimostrano false,
   non si giudicano a occhio su uno screenshot. */
const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "..", "src", "cockpit.js"), "utf8");
const m = src.match(/window\.CK_GEOM\s*=\s*\{([\s\S]*?)\n\};/);
if (!m) { console.error("FAIL: CK_GEOM non trovato in src/cockpit.js"); process.exit(1); }
const G = eval("({" + m[1].replace(/([A-Z0-9_]+):/g, '"$1":') + "})");

let bad = 0;
const chk = (cond, msg) => { if (!cond) { console.error("FAIL " + msg); bad++; } else console.log("ok   " + msg); };
const f = n => n.toFixed(3);

// zone radiali, dall'esterno verso il centro
const lblIn   = G.R_LBL - G.F_LBL / 2;          // bordo interno etichette
const bandOut = G.R_BAND + G.W_BAND / 2;
const bandIn  = G.R_BAND - G.W_BAND / 2;

chk(G.R_LBL + G.F_LBL / 2 < 1,
  "etichette dentro il vetro: " + f(G.R_LBL + G.F_LBL / 2) + " < 1");
chk(lblIn > bandOut,
  "etichette sopra la fascia: " + f(lblIn) + " > " + f(bandOut));
chk(G.R_TICK_OUT < bandIn,
  "tacche sotto la fascia: " + f(G.R_TICK_OUT) + " < " + f(bandIn));
chk(G.R_TICK_OUT < lblIn - 0.05,
  "aria tacche/etichette >= 0.05r: " + f(lblIn - G.R_TICK_OUT));
chk(G.R_TICK_MAJ > G.R_NEEDLE + 0.03,
  "lancetta non tocca le tacche, aria >= 0.03r: " + f(G.R_TICK_MAJ - G.R_NEEDLE));
chk(G.R_TICK_MIN > G.R_TICK_MAJ,
  "tacche minori piu' corte delle maggiori");

// display: la lancetta non deve mai coprirlo.
// corsa 135°..405°, il punto piu' basso raggiunto e' a 135° (o 45°): sin=0.7071
const needleMaxY = G.R_NEEDLE * Math.sin(Math.PI * 0.75);
const dispTop = G.Y_DISP - G.F_DISP / 2;
chk(dispTop > needleMaxY + 0.05,
  "display sotto la corsa della lancetta, aria >= 0.05r: "
  + f(dispTop - needleMaxY) + " (lancetta max y " + f(needleMaxY) + ", display top " + f(dispTop) + ")");
chk(G.Y_DISP + G.F_DISP / 2 < 1,
  "display dentro il vetro: " + f(G.Y_DISP + G.F_DISP / 2) + " < 1");

// il display sta nell'arco morto (405°..495°, cioe' il settore basso di 90°)
chk(G.A0 > Math.PI / 2 && (G.A0 + G.SW) < Math.PI * 2.5,
  "arco morto in basso presente: apertura " + f(G.SW / Math.PI * 180) + "° su 360°");

// l'etichetta piu' bassa (a 135° e 405°) non invade la colonna del display
const lblLowY = G.R_LBL * Math.sin(Math.PI * 0.75);
const lblLowX = Math.abs(G.R_LBL * Math.cos(Math.PI * 0.75));
chk(lblLowY < dispTop || lblLowX > 0.30,
  "etichette basse fuori dalla colonna del display: x " + f(lblLowX) + " y " + f(lblLowY));

console.log(bad ? "\n" + bad + " invarianti violati" : "\nGEOMETRIA OK — nessuna sovrapposizione possibile");
process.exit(bad ? 1 : 0);
