#!/usr/bin/env python3
"""
sdi_fetch.py — ciclo passivo Openapi SDI: scarica le fatture ricevute (type=1) in XML FatturaPA.

Uso:
  python3 scripts/sdi_fetch.py                 # sandbox (default), scarica tutto il nuovo
  python3 scripts/sdi_fetch.py --prod          # produzione (NON usare senza via libera di Walter)
  python3 scripts/sdi_fetch.py --since 2026-01-01

Perche polling e non callback: la callback vuole un URL HTTPS pubblico che non abbiamo.
GET /invoices e gratis (1000/giorno), /invoices_download costa 0,001 EUR/fattura. D-016.

Idempotente: salta gli uuid gia presenti in data/openapi/xml/.
"""
import argparse, json, os, sys, time, urllib.error, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOKEN_FILE = os.path.join(ROOT, "data", "openapi", "sandbox_token")
XML_DIR = os.path.join(ROOT, "data", "openapi", "xml")
META_FILE = os.path.join(ROOT, "data", "openapi", "invoices_meta.jsonl")


def token():
    t = os.environ.get("OPENAPI_TOKEN")
    if t:
        return t.strip()
    if not os.path.exists(TOKEN_FILE):
        sys.exit(f"token assente: crea {TOKEN_FILE} o esporta OPENAPI_TOKEN")
    return open(TOKEN_FILE).read().strip()


def call(host, path, tok, accept="application/json", query=None, raw=False, retries=3):
    url = f"https://{host}{path}"
    if query:
        url += "?" + urllib.parse.urlencode(query)
    req = urllib.request.Request(url, headers={
        "Authorization": f"Bearer {tok}",
        "Accept": accept,
        "User-Agent": "meduza-sdi-fetch/1.0",
    })
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                body = r.read()
                return body if raw else json.loads(body)
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")
            # 429 / 5xx: backoff. Il resto e un errore vero, va mostrato.
            if e.code in (429, 500, 502, 503, 504) and attempt < retries - 1:
                wait = 2 ** attempt * 3
                print(f"  HTTP {e.code}, retry in {wait}s", file=sys.stderr)
                time.sleep(wait)
                continue
            sys.exit(f"HTTP {e.code} su {url}\n{body}")
        except urllib.error.URLError as e:
            if attempt < retries - 1:
                time.sleep(2 ** attempt * 3)
                continue
            sys.exit(f"rete: {e} su {url}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--prod", action="store_true", help="produzione invece di sandbox")
    ap.add_argument("--since", help="solo fatture con invoiceDate dopo YYYY-MM-DD")
    ap.add_argument("--max-pages", type=int, default=100)
    a = ap.parse_args()

    host = "sdi.openapi.it" if a.prod else "test.sdi.openapi.it"
    tok = token()
    os.makedirs(XML_DIR, exist_ok=True)
    have = {f[:-4] for f in os.listdir(XML_DIR) if f.endswith(".xml")}

    print(f"host={host}  xml_locali={len(have)}")
    new = skipped = 0
    page = 1
    # ⚠️ Quirk verificato in sandbox 2026-09-11: GET /invoices SENZA filtri restituisce 0
    # risultati, e con solo type=1 ne restituisce una parte (cache lato Openapi).
    # type=1 + createdAt[after] restituisce l'insieme completo. Il filtro data NON e
    # opzionale: e' quello che rende la lista affidabile. Non rimuoverlo. Vedi D-017.
    since = a.since or "2000-01-01"
    while page <= a.max_pages:
        q = {"type": 1, "page": page, "createdAt[after]": since}
        if a.since:
            q["invoiceDate[after]"] = a.since
        res = call(host, "/invoices", tok, query=q)
        rows = res.get("data") or []
        if not rows:
            break
        for inv in rows:
            uuid = inv["uuid"]
            if uuid in have:
                skipped += 1
                continue
            xml = call(host, f"/invoices_download/{uuid}", tok,
                       accept="application/xml", raw=True)
            with open(os.path.join(XML_DIR, f"{uuid}.xml"), "wb") as fh:
                fh.write(xml)
            snd = inv.get("sender") or {}
            with open(META_FILE, "a") as fh:
                fh.write(json.dumps({
                    "uuid": uuid,
                    "created_at": inv.get("created_at"),
                    "sender_vat": snd.get("business_vat_number_code") or snd.get("businessVatNumberCode"),
                    "sender_name": snd.get("business_name") or snd.get("businessName"),
                    "bytes": len(xml),
                }, ensure_ascii=False) + "\n")
            new += 1
            print(f"  + {uuid}  {len(xml)}B  {snd.get('business_name') or ''}")
        if not res.get("hasMore"):
            break
        page += 1

    print(f"FETCH OK — nuove {new}, gia presenti {skipped}, totale locale {len(have)+new}")


if __name__ == "__main__":
    main()
