/* MARGINMASTER · server — log su una riga, JSON, verso stdout (lo raccoglie journald).
 * Mai: cookie, intestazioni, query string, corpi. Il percorso si registra SENZA `?…` perche' un token o un
 * filtro di ricerca non devono finire nei log. */
"use strict";

function riga(livello, msg, extra) {
  const o = Object.assign({ t: new Date().toISOString(), l: livello, m: msg }, extra || {});
  (livello === "error" ? process.stderr : process.stdout).write(JSON.stringify(o) + "\n");
}
module.exports = {
  info: (m, x) => riga("info", m, x),
  warn: (m, x) => riga("warn", m, x),
  error: (m, x) => riga("error", m, x),
};
