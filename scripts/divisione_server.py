#!/usr/bin/env python3
"""Pannello della divisione gestionali (D-127). Solo libreria standard.

    python3 scripts/divisione_server.py --port 8788

Un solo file di verita': data/divisione/divisione.json (fuori da git).
Walter lo compila dal browser; l'agente lo legge e lo aggiorna con gli stessi campi.
Ogni salvataggio lascia una copia in data/divisione/storico/.
Accesso: Basic auth, utente qualunque, password in data/divisione/.password.
"""
import argparse, base64, html, json, os, shutil, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "divisione")
DATI = os.path.join(ROOT, "divisione.json")
STORICO = os.path.join(ROOT, "storico")
PWD = open(os.path.join(ROOT, ".password")).read().strip()

# Sezione -> colonne. Cambiare qui cambia il pannello; il JSON segue.
SCHEMA = {
    "clienti":   ("Clienti e soci", ["nome", "ruolo", "stato", "condizioni", "note"]),
    "incassi":   ("Incassi (cosa ci pagano)", ["data", "cliente", "descrizione", "importo", "stato"]),
    "costi":     ("Costi (cosa paghiamo)", ["voce", "importo", "frequenza", "da_quando", "stato"]),
    "sviluppi":  ("Prossimi sviluppi", ["titolo", "cliente", "priorita", "stato", "note"]),
    "scadenze":  ("Scadenze", ["data", "cosa", "chi", "stato"]),
    "pipeline":  ("Pipeline (prospect)", ["nome", "contatto", "fase", "prossimo_passo", "note"]),
}
SUGG = {
    "stato": "es. pagato / da pagare / attivo / fatto / aperto",
    "importo": "€, es. 900",
    "priorita": "alta / media / bassa",
    "fase": "contatto / demo / offerta / chiuso",
}


def carica():
    if not os.path.exists(DATI):
        return {"aggiornato": "", "note": "", **{k: [] for k in SCHEMA}}
    with open(DATI, encoding="utf-8") as f:
        d = json.load(f)
    for k in SCHEMA:
        d.setdefault(k, [])
    d.setdefault("note", "")
    return d


def salva(d, chi):
    os.makedirs(STORICO, exist_ok=True)
    if os.path.exists(DATI):
        shutil.copy(DATI, os.path.join(STORICO, time.strftime("%Y%m%d-%H%M%S") + ".json"))
    d["aggiornato"] = time.strftime("%Y-%m-%d %H:%M") + " · " + chi
    tmp = DATI + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=2)
    os.replace(tmp, DATI)


def euro(v):
    try:
        return float(str(v).replace("€", "").replace(".", "").replace(",", ".").strip() or 0)
    except ValueError:
        return 0.0


CSS = """body{font:15px/1.45 system-ui,sans-serif;margin:0;background:#f5f7f6;color:#14201b}
main{max-width:1100px;margin:auto;padding:16px}h1{font-size:20px;margin:4px 0}
.sub{color:#4a5a53;font-size:13px}.kpi{display:flex;gap:10px;flex-wrap:wrap;margin:14px 0}
.kpi div{background:#fff;border:1px solid #d5ddd9;border-radius:8px;padding:10px 14px;min-width:150px}
.kpi b{display:block;font-size:22px;font-variant-numeric:tabular-nums}
section{background:#fff;border:1px solid #d5ddd9;border-radius:8px;margin:14px 0;padding:12px;overflow-x:auto}
h2{font-size:16px;margin:0 0 8px}table{border-collapse:collapse;width:100%}
td{padding:2px}input,textarea{width:100%;box-sizing:border-box;font:inherit;padding:6px;border:1px solid #c4cec9;border-radius:6px}
input{min-width:110px}textarea{min-height:120px}th{text-align:left;font-size:12px;color:#4a5a53;padding:2px 4px}
button{font:inherit;padding:10px 18px;border:0;border-radius:6px;background:#1f6f4a;color:#fff;position:sticky;bottom:10px}
.ok{background:#e3f4ea;border:1px solid #9fd3b4;padding:8px;border-radius:6px}"""


def pagina(d, msg=""):
    e = html.escape
    inc = d["incassi"]
    pagato = sum(euro(r.get("importo")) for r in inc if "pagat" in str(r.get("stato", "")).lower())
    dapag = sum(euro(r.get("importo")) for r in inc if "pagat" not in str(r.get("stato", "")).lower())
    mese = 0.0
    for r in d["costi"]:
        f = str(r.get("frequenza", "")).lower()
        v = euro(r.get("importo"))
        mese += v / 12 if "ann" in f else v if "mes" in f else 0
    aperti = sum(1 for r in d["sviluppi"] if "fatt" not in str(r.get("stato", "")).lower())
    out = [f"<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
           f"<title>Divisione gestionali</title><style>{CSS}</style><main>"
           f"<h1>Divisione gestionali</h1><div class=sub>Aggiornato: {e(d.get('aggiornato') or '—')}</div>"]
    if msg:
        out.append(f"<p class=ok>{e(msg)}</p>")
    out.append("<div class=kpi>"
               f"<div>Incassato<b>{pagato:,.0f} €</b></div><div>Da incassare<b>{dapag:,.0f} €</b></div>"
               f"<div>Costi al mese<b>{mese:,.0f} €</b></div><div>Sviluppi aperti<b>{aperti}</b></div></div>"
               .replace(",", "."))
    out.append("<form method=post>")
    for k, (tit, cols) in SCHEMA.items():
        righe = d[k] + [{}, {}]  # due righe vuote per aggiungere
        out.append(f"<section><h2>{e(tit)}</h2><table><tr>"
                   + "".join(f"<th>{e(c.replace('_', ' '))}</th>" for c in cols) + "</tr>")
        for i, r in enumerate(righe):
            out.append("<tr>" + "".join(
                f"<td><input name='{k}.{i}.{c}' value='{e(str(r.get(c, '')), True)}'"
                f" placeholder='{e(SUGG.get(c, ''), True) if not r else ''}'></td>" for c in cols) + "</tr>")
        out.append("</table><div class=sub>Riga vuota = cancellata. Le due in fondo servono per aggiungere.</div></section>")
    out.append(f"<section><h2>Note libere</h2><textarea name=note>{e(d.get('note', ''))}</textarea></section>"
               "<button>Salva</button></form></main>")
    return "".join(out)


class H(BaseHTTPRequestHandler):
    def _auth(self):
        a = self.headers.get("Authorization", "")
        if a.startswith("Basic "):
            try:
                if base64.b64decode(a[6:]).decode().split(":", 1)[1] == PWD:
                    return True
            except Exception:
                pass
        self.send_response(401)
        self.send_header("WWW-Authenticate", 'Basic realm="divisione"')
        self.end_headers()
        return False

    def _html(self, s):
        b = s.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if self._auth():
            self._html(pagina(carica()))

    def do_POST(self):
        if not self._auth():
            return
        n = int(self.headers.get("Content-Length", 0))
        if n > 2_000_000:
            self.send_response(413); self.end_headers(); return
        q = parse_qs(self.rfile.read(n).decode(), keep_blank_values=True)
        d = carica()
        for k, (_, cols) in SCHEMA.items():
            righe = {}
            for key, val in q.items():
                if key.startswith(k + "."):
                    _, i, c = key.split(".", 2)
                    if c in cols:
                        righe.setdefault(int(i), {})[c] = val[0].strip()
            d[k] = [righe[i] for i in sorted(righe) if any(righe[i].values())]
        d["note"] = q.get("note", [""])[0]
        salva(d, "Walter (pannello)")
        self._html(pagina(d, "Salvato."))

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8788)
    a = ap.parse_args()
    ThreadingHTTPServer((a.host, a.port), H).serve_forever()
