#!/usr/bin/env python3
"""MEDUZA MVP - generatore dataset sintetico + build cruscotto single-file.

Genera 24 mesi di dati verosimili per un locale multi-centro a Bisceglie
(ristorante/pizzeria/lido/feste/DJ/bar) con stagionalita' adriatica reale,
poi inietta i dati INLINE nell'HTML (niente fetch: file:// blocca CORS,
il cliente deve poter aprire il file con doppio click).

Uso:
  python3 scripts/seed.py          -> dist/meduza-cruscotto.html + data/meduza.json
  python3 scripts/seed.py --preview -> private/preview.html, senza file in data/ o dist/

Deterministico: seed fisso -> stessa demo ogni volta.
"""
import json, math, random, datetime as dt, pathlib, subprocess, sys

random.seed(20260821)
ROOT = pathlib.Path(__file__).resolve().parent.parent
ANTEPRIMA = "--preview" in sys.argv

# ---------------------------------------------------------------- encoding
# OGNI lettura e scrittura di questo file passa `encoding="utf-8"`, e non e' pedanteria.
# `Path.read_text()`/`write_text()` senza encoding usano il default della LOCALE, che su
# Linux e' UTF-8 ma su Windows e' **cp1252**. Le due facce del difetto non sono simmetriche:
#   · in LETTURA si sente subito — misurato il 17/09 sulla macchina VS Code, riga 528:
#     `UnicodeDecodeError: 'charmap' codec can't decode byte 0x8f`, il seed non parte.
#   · in SCRITTURA e' MUTO, ed e' quella pericolosa: con `ensure_ascii=False` il JSON esce
#     pieno di `€` e di accenti, e cp1252 li scrive in byte che nessun altro qui sa leggere.
#     Il seed direbbe "1976 KB scritti", e il guasto comparirebbe dopo, altrove, in un
#     artefatto da ~2 MB — cioe' nel posto sbagliato per capirlo.
# Dichiararlo qui rende il generatore deterministico anche fra sistemi operativi, che e'
# tutto il punto di `random.seed()`: se i byte in uscita dipendono dalla macchina, la
# fixture non e' riproducibile e due suite verdi su due PC non dicono la stessa cosa.
UTF8 = {"encoding": "utf-8"}

# In SCRITTURA serve anche `newline="\n"`, che e' un difetto diverso e indipendente.
# `write_text()` apre in modo testo con `newline=None`, cioe' traduce ogni `\n` nel separatore
# della piattaforma: su Windows l'HTML uscirebbe con 3.899 `\r\n` dove sul Pi ha `\n`.
# Non e' un guasto visibile — il browser e jsdom leggono uguale, e `dist/` e' gitignorato —
# ma rende i due artefatti diversi byte per byte fra le due macchine, e allora la promessa
# del docstring ("seed fisso -> stessa demo ogni volta") vale solo dentro una macchina.
# Serve per la ragione per cui il Pi ha appena reso il manifest del contratto una funzione
# pura dei sorgenti: se due esecuzioni della stessa cosa danno byte diversi, il confronto fra
# due fixture non puo' dimostrare che una modifica e' inerte, e resta solo il "sembra uguale".
UTF8_OUT = {"encoding": "utf-8", "newline": "\n"}

# ---------------------------------------------------------------- config reali
# La tassonomia e il piano dei conti NON sono anagrafiche sintetiche: sono le
# config che andranno in produzione. Il seed le legge invece di duplicarle, cosi'
# l'MVP dimostra il motore vero e non una copia divergente.
TASSONOMIA = json.loads((ROOT / "config" / "tassonomia.json").read_text(**UTF8))
CONTI = json.loads((ROOT / "config" / "conti.json").read_text(**UTF8))
TASS_BY_NOME = {r["nome"]: r for r in TASSONOMIA["referenze"]}

# ---------------------------------------------------------------- anagrafiche
CENTRI = ["Ristorante", "Pizzeria", "Lido", "Feste private", "DJ set", "Bar"]

# peso base sul fatturato + quanto e' stagionale (1.0 = estremamente estivo)
CENTRO_CFG = {
    "Ristorante":    dict(peso=0.34, stag=0.35, margine=0.68, ticket=42),
    "Pizzeria":      dict(peso=0.24, stag=0.30, margine=0.74, ticket=24),
    "Lido":          dict(peso=0.16, stag=0.95, margine=0.80, ticket=18),
    "Feste private": dict(peso=0.14, stag=0.55, margine=0.62, ticket=65),
    "DJ set":        dict(peso=0.06, stag=0.85, margine=0.71, ticket=22),
    "Bar":           dict(peso=0.06, stag=0.60, margine=0.82, ticket=9),
}

FORNITORI = [
    ("Ittica Adriatica srl",      "Pesce",     0.20),
    ("Caseificio Murgia",         "Latticini", 0.13),
    ("Molino Pugliese spa",       "Farine",    0.09),
    ("Ortofrutta Bisceglie",      "Ortofrutta",0.15),
    ("Carni Sud distribuzione",   "Carne",     0.14),
    ("Beverage Levante",          "Bevande",   0.16),
    ("Cantine di Puglia",         "Vini",      0.08),
    ("Pulimax forniture",         "Non food",  0.05),
]

PRODOTTI = [
    # nome, categoria, prezzo base EUR/unita, unita, volatilita prezzo
    ("Gambero rosso di Gallipoli", "Pesce",      38.00, "kg", 0.22),
    ("Polpo fresco",               "Pesce",      14.50, "kg", 0.18),
    ("Cozze nere",                 "Pesce",       3.20, "kg", 0.15),
    ("Branzino",                   "Pesce",      12.80, "kg", 0.12),
    ("Mozzarella fiordilatte",     "Latticini",   6.40, "kg", 0.07),
    ("Burrata di Andria",          "Latticini",   9.80, "kg", 0.08),
    ("Parmigiano 24 mesi",         "Latticini",  16.90, "kg", 0.05),
    ("Farina 00 W300",             "Farine",      0.85, "kg", 0.09),
    ("Semola rimacinata",          "Farine",      1.10, "kg", 0.08),
    ("Pomodorino datterino",       "Ortofrutta",  2.90, "kg", 0.19),
    ("Zucchine",                   "Ortofrutta",  1.60, "kg", 0.26),
    ("Insalata mista",             "Ortofrutta",  2.20, "kg", 0.21),
    ("Olio EVO Coratina",          "Ortofrutta",  8.50, "lt", 0.06),
    ("Manzo scottona",             "Carne",      13.40, "kg", 0.10),
    ("Pollo a busto",              "Carne",       4.30, "kg", 0.11),
    ("Birra artigianale 33cl",     "Bevande",     1.35, "pz", 0.04),
    ("Acqua 1lt vetro",            "Bevande",     0.42, "pz", 0.03),
    ("Coca Cola 20cl",             "Bevande",     0.58, "pz", 0.04),
    ("Primitivo DOC bottiglia",    "Vini",        7.20, "pz", 0.05),
    ("Verdeca IGP bottiglia",      "Vini",        5.10, "pz", 0.05),
    ("Detergente professionale",   "Non food",    3.80, "lt", 0.03),
    ("Tovagliato monouso",         "Non food",    0.14, "pz", 0.02),
]

CAMERIERI = ["Antonio L.", "Marilena P.", "Giuseppe C.", "Sara D.", "Michele V.", "Ilaria T."]

RICETTE = [
    # piatto, centro, categoria menu, prezzo vendita, peso nel mix del centro, [(prodotto, qty)]
    ("Crudo di gambero",       "Ristorante",    "Antipasti",  24.00, 0.11, [("Gambero rosso di Gallipoli", 0.13), ("Olio EVO Coratina", 0.02)]),
    ("Polpo e patate",         "Ristorante",    "Antipasti",  18.00, 0.13, [("Polpo fresco", 0.22), ("Olio EVO Coratina", 0.02)]),
    ("Spaghetti alle cozze",   "Ristorante",    "Primi",      16.00, 0.19, [("Cozze nere", 0.45), ("Semola rimacinata", 0.12), ("Pomodorino datterino", 0.10)]),
    ("Orecchiette datterino",  "Ristorante",    "Primi",      13.00, 0.14, [("Semola rimacinata", 0.14), ("Pomodorino datterino", 0.16), ("Parmigiano 24 mesi", 0.02)]),
    ("Branzino al sale",       "Ristorante",    "Secondi",    22.00, 0.12, [("Branzino", 0.42), ("Insalata mista", 0.08)]),
    ("Tagliata di scottona",   "Ristorante",    "Secondi",    26.00, 0.15, [("Manzo scottona", 0.32), ("Zucchine", 0.15)]),
    ("Verdeca in caraffa",     "Ristorante",    "Vini",        9.00, 0.16, [("Verdeca IGP bottiglia", 0.75)]),
    ("Margherita",             "Pizzeria",      "Pizze",       7.00, 0.30, [("Farina 00 W300", 0.25), ("Mozzarella fiordilatte", 0.12), ("Pomodorino datterino", 0.09)]),
    ("Marinara",               "Pizzeria",      "Pizze",       5.50, 0.11, [("Farina 00 W300", 0.25), ("Pomodorino datterino", 0.11), ("Olio EVO Coratina", 0.02)]),
    ("Bufala e datterino",     "Pizzeria",      "Pizze",       9.50, 0.22, [("Farina 00 W300", 0.25), ("Mozzarella fiordilatte", 0.15), ("Pomodorino datterino", 0.12)]),
    ("Burrata e crudo",        "Pizzeria",      "Pizze",      11.50, 0.19, [("Farina 00 W300", 0.25), ("Burrata di Andria", 0.15)]),
    ("Birra artigianale",      "Pizzeria",      "Bevande",     5.00, 0.18, [("Birra artigianale 33cl", 1.0)]),
    ("Insalatona lido",        "Lido",          "Insalate",    9.50, 0.24, [("Insalata mista", 0.20), ("Pomodorino datterino", 0.10), ("Parmigiano 24 mesi", 0.03)]),
    ("Panino gourmet",         "Lido",          "Panini",      8.50, 0.26, [("Farina 00 W300", 0.14), ("Manzo scottona", 0.12)]),
    ("Piadina zucchine",       "Lido",          "Panini",      7.00, 0.17, [("Farina 00 W300", 0.12), ("Zucchine", 0.14), ("Mozzarella fiordilatte", 0.06)]),
    ("Bibita al banco",        "Lido",          "Bevande",     3.00, 0.19, [("Coca Cola 20cl", 1.0)]),
    ("Acqua 1lt",              "Lido",          "Bevande",     2.00, 0.14, [("Acqua 1lt vetro", 1.0)]),
    ("Menu banqueting mare",   "Feste private", "Banqueting", 65.00, 0.44, [("Gambero rosso di Gallipoli", 0.09), ("Polpo fresco", 0.12), ("Cozze nere", 0.20),
                                                                            ("Semola rimacinata", 0.12), ("Olio EVO Coratina", 0.03), ("Tovagliato monouso", 4.0)]),
    ("Menu banqueting terra",  "Feste private", "Banqueting", 58.00, 0.31, [("Manzo scottona", 0.26), ("Burrata di Andria", 0.08), ("Zucchine", 0.18),
                                                                            ("Semola rimacinata", 0.12), ("Tovagliato monouso", 4.0)]),
    ("Open bar evento",        "Feste private", "Bevande",    18.00, 0.15, [("Primitivo DOC bottiglia", 0.30), ("Birra artigianale 33cl", 1.2), ("Coca Cola 20cl", 1.0)]),
    ("Menu bimbi",             "Feste private", "Banqueting", 28.00, 0.10, [("Farina 00 W300", 0.20), ("Mozzarella fiordilatte", 0.10), ("Pollo a busto", 0.18)]),
    ("Long drink",             "DJ set",        "Bevande",     8.00, 0.42, [("Coca Cola 20cl", 1.0), ("Primitivo DOC bottiglia", 0.12)]),
    ("Bottiglia al tavolo",    "DJ set",        "Vini",       32.00, 0.28, [("Primitivo DOC bottiglia", 1.0)]),
    ("Birra al banco",         "DJ set",        "Bevande",     5.00, 0.30, [("Birra artigianale 33cl", 1.0)]),
    ("Spritz",                 "Bar",           "Bevande",     5.00, 0.34, [("Primitivo DOC bottiglia", 0.10)]),
    ("Caffe e pasticceria",    "Bar",           "Bevande",     2.50, 0.28, [("Farina 00 W300", 0.05), ("Parmigiano 24 mesi", 0.005)]),
    ("Calice di Verdeca",      "Bar",           "Vini",        6.00, 0.22, [("Verdeca IGP bottiglia", 0.20)]),
    ("Analcolico",             "Bar",           "Bevande",     4.00, 0.16, [("Coca Cola 20cl", 1.0)]),
]

COSTI_FISSI = {
    "Affitto":              4200.0,
    "Utenze":               2100.0,
    "Personale":           19500.0,
    "Contributi e IRAP":    5850.0,
    "Ammortamenti":         1850.0,
    "Assicurazioni":         480.0,
    "Commercialista":        650.0,
    "Manutenzioni":          720.0,
    "Software e POS":        240.0,
}

# classificazione richiesta dal cliente: costi fissi / variabili / personale /
# tassazione su lavoro / ammortamenti. Serve alla vista "Costi e categorie".
FISSI_CLASS = {
    "Affitto":            "Struttura",
    "Utenze":             "Struttura",
    "Personale":          "Personale",
    "Contributi e IRAP":  "Tassazione su lavoro",
    "Ammortamenti":       "Ammortamenti",
    "Assicurazioni":      "Struttura",
    "Commercialista":     "Servizi",
    "Manutenzioni":       "Servizi",
    "Software e POS":     "Servizi",
}

# ---------------------------------------------------------------- stagionalita
def stagionalita(month, forza):
    """1.0 = media annua. Picco luglio/agosto, minimo gennaio/febbraio."""
    base = math.cos((month - 8) / 12 * 2 * math.pi)  # 1 ad agosto, -1 a febbraio
    return 1.0 + forza * base * 0.85


def giorno_settimana_mult(wd):
    return [0.72, 0.68, 0.78, 0.88, 1.22, 1.55, 1.34][wd]


# ---------------------------------------------------------------- ricavi
START = dt.date(2024, 9, 1)
END = dt.date(2026, 8, 21)
FATTURATO_MESE_BASE = 96000.0

ricavi = []
d = START
while d <= END:
    smult = giorno_settimana_mult(d.weekday())
    for centro, cfg in CENTRO_CFG.items():
        st = stagionalita(d.month, cfg["stag"])
        if centro == "Lido" and d.month in (11, 12, 1, 2, 3):
            continue  # lido chiuso
        if centro == "DJ set" and d.weekday() not in (4, 5):
            continue  # solo ven/sab
        base_gg = FATTURATO_MESE_BASE * cfg["peso"] / 30.0
        # crescita YoY ~+7% + rumore
        yoy = 1.0 + 0.07 * ((d - START).days / 365.0)
        noise = random.gauss(1.0, 0.14)
        imp = max(0.0, base_gg * st * smult * yoy * noise)
        if imp < 1:
            continue
        coperti = max(1, int(imp / cfg["ticket"] * random.gauss(1.0, 0.08)))
        ricavi.append({
            "data": d.isoformat(),
            "centro": centro,
            "imponibile": round(imp, 2),
            "coperti": coperti,
            "margine_lordo": round(imp * cfg["margine"] * random.gauss(1.0, 0.03), 2),
            "cameriere": random.choice(CAMERIERI),
        })
    d += dt.timedelta(days=1)

# ---------------------------------------------------------------- acquisti
PROD_MAP = {p[0]: p for p in PRODOTTI}
FORN_BY_CAT = {}
for nome, cat, quota in FORNITORI:
    FORN_BY_CAT.setdefault(cat, []).append(nome)

# Ogni prodotto sintetico DEVE esistere in tassonomia: e' la regola "ogni campo
# sintetico ha una fonte reale identificata". Se qualcuno aggiunge un prodotto
# senza referenza, il build si ferma qui invece di produrre una categoria piatta.
_orfani = [p[0] for p in PRODOTTI if p[0] not in TASS_BY_NOME]
if _orfani:
    sys.exit("ERRORE: prodotti senza referenza in tassonomia.json: " + ", ".join(_orfani))


def merceologia(pnome):
    """Categoria/sottocategoria/codice del PRODOTTO, dalla tassonomia.

    Non dal fornitore: l'Olio EVO arriva dall'ortofrutticolo ma non e' ortofrutta.
    Prima di questa funzione la categoria della riga era quella del fornitore e
    inquinava il costo ortofrutta di tutto l'olio comprato."""
    r = TASS_BY_NOME[pnome]
    return r["categoria"], r["sottocategoria"], r["codice"]


# Descrizioni "sporche": in fattura il fornitore scrive testo libero, non il nome
# canonico. Peschiamo dagli alias veri per far girare il normalizzatore su input
# realistico (MOLL.BIV.VIVI CT/10 e simili) invece che su nomi gia' puliti.
def descrizione_fattura(pnome):
    al = TASS_BY_NOME[pnome].get("alias") or []
    return random.choice(al) if al else pnome


# Righe che il motore NON deve riconoscere: servono a popolare la coda e a
# dimostrare che l'MVP non finge una copertura del 100%. Sono acquisti veri
# (il costo esiste) con referenza ignota: categoria "Non classificato".
RIGHE_SPORCHE = [
    ("PANE CARASAU CT/6", "pz", 4.20),
    ("SERVIZIO TRASPORTO E LOGISTICA", "pz", 18.00),
    ("CASSETTE POLISTIROLO A RENDERE", "pz", 0.85),
    ("MISTO FRITTURA PANATO SURG.", "kg", 7.40),
    ("CONTRIBUTO CONAI ASSOLTO", "pz", 1.10),
    ("OLIO DI SEMI DI GIRASOLE LT", "lt", 2.30),
]

acquisti = []
n_fatt = 0
d = START
while d <= END:
    # consegne: lun/mer/ven + sab in alta stagione
    consegna = d.weekday() in (0, 2, 4) or (d.weekday() == 5 and d.month in (6, 7, 8))
    if consegna:
        for fnome, fcat, quota in FORNITORI:
            if random.random() > 0.72:
                continue
            n_fatt += 1
            righe = []
            prods = [p for p in PRODOTTI if p[1] == fcat]
            # una riga non riconoscibile ogni tanto: la coda deve avere di che vivere
            if random.random() < 0.055:
                sd, sunit, sprezzo = random.choice(RIGHE_SPORCHE)
                sqty = round(random.uniform(2, 18), 2)
                righe.append({
                    "prodotto": sd, "descrizione": sd,
                    "categoria": "Non classificato", "sottocategoria": None, "codice": None,
                    "unita": sunit, "qty": sqty,
                    "prezzo_unitario": round(sprezzo, 3),
                    "totale": round(sprezzo * sqty, 2),
                    "lotto": f"L{d.strftime('%y%m%d')}-{random.randint(100,999)}",
                })
            for pnome, pcat, pbase, unit, vol in random.sample(prods, min(len(prods), random.randint(1, 3))):
                st = stagionalita(d.month, 0.30)
                # drift inflattivo + shock stagionali sul fresco
                drift = 1.0 + 0.055 * ((d - START).days / 365.0)
                prezzo = pbase * drift * random.gauss(1.0, vol) * (st if pcat in ("Pesce", "Ortofrutta") else 1.0)
                prezzo = max(pbase * 0.55, prezzo)
                qty = round(random.uniform(4, 40) * (1.6 if d.month in (7, 8) else 1.0), 2)
                mcat, msub, mcod = merceologia(pnome)
                righe.append({
                    "prodotto": pnome,
                    "descrizione": descrizione_fattura(pnome),
                    "categoria": mcat, "sottocategoria": msub, "codice": mcod,
                    "categoria_fornitore": pcat,
                    "unita": unit,
                    "qty": qty, "prezzo_unitario": round(prezzo, 3),
                    "totale": round(prezzo * qty, 2),
                    "lotto": f"L{d.strftime('%y%m%d')}-{random.randint(100,999)}",
                })
            if righe:
                acquisti.append({
                    "numero": f"{n_fatt:04d}/{d.year}", "data": d.isoformat(),
                    # idSdi sintetico: e' l'identificativo che rende un alert risalibile al
                    # documento (D-031). Sui dati veri arriva dallo SdI; qui va comunque
                    # generato, altrimenti la demo mostra n/d dove il reale mostra il numero
                    # e la vista sembra rotta quando non lo e'.
                    "idSdi": 40000000 + n_fatt,
                    "fornitore": fnome, "categoria_fornitore": fcat,
                    "righe": righe,
                    "totale": round(sum(r["totale"] for r in righe), 2),
                })
    d += dt.timedelta(days=1)

# ---------------------------------------------------------------- food cost
foodcost = []
for piatto, centro, cat_menu, pv, peso, ingr in RICETTE:
    # prezzo medio ultimi 60gg
    cutoff = (END - dt.timedelta(days=60)).isoformat()
    costo = 0.0
    dett = []
    for pnome, qty in ingr:
        px = [r["prezzo_unitario"] for f in acquisti if f["data"] >= cutoff
              for r in f["righe"] if r["prodotto"] == pnome]
        if not px:
            px = [PROD_MAP[pnome][2]]
        avg = sum(px) / len(px)
        costo += avg * qty
        dett.append({"prodotto": pnome, "qty": qty, "prezzo_medio": round(avg, 3),
                     "costo": round(avg * qty, 2)})
    foodcost.append({
        "piatto": piatto, "centro": centro, "cat_menu": cat_menu,
        "prezzo_vendita": pv, "peso": peso,
        "costo_materie": round(costo, 2),
        "food_cost_pct": round(costo / pv * 100, 1),
        "margine_eur": round(pv - costo, 2),
        "ingredienti": dett,
    })

# normalizza i pesi del mix dentro ogni centro: la somma deve fare 1.0, altrimenti
# il fatturato per referenza non riconcilia col fatturato del centro.
for centro in CENTRI:
    tot_peso = sum(f["peso"] for f in foodcost if f["centro"] == centro)
    if tot_peso:
        for f in foodcost:
            if f["centro"] == centro:
                f["peso"] = round(f["peso"] / tot_peso, 6)

# oscillazione mensile del mix: senza questa il peso di ogni piatto sarebbe
# costante nel tempo e il confronto storico per referenza non direbbe nulla.
MESI_SERIE = []
_m = dt.date(START.year, START.month, 1)
while _m <= END:
    MESI_SERIE.append(_m.isoformat()[:7])
    _m = (_m.replace(day=28) + dt.timedelta(days=8)).replace(day=1)

for f in foodcost:
    f["wobble"] = [round(max(0.35, random.gauss(1.0, 0.16)), 3) for _ in MESI_SERIE]

# ---------------------------------------------------------------- alert prezzi
# UNA SOLA definizione di alert prezzo in tutto il progetto. Questo blocco replica
# scripts/build_reale.js riga per riga: stessa chiave di serie (D-028), stesso
# confronto prima-vs-ultima fornitura (D-029), stesso prezzo effettivo
# (totale/quantita, sconti di riga inclusi), stessi campi di prova documentale
# (qty, numero, idSdi -> D-031). Prima divergevano: il sintetico faceva
# ultima-vs-media-delle-6-precedenti e non portava ne' unita ne' idSdi, quindi la
# vista alert -- scritta per lo schema reale -- rendeva `undefined` sulla demo.
# Due generatori con due definizioni della stessa metrica sono un bug che si vede
# solo in produzione, ed e' esattamente cio' che e' successo.
serie_s = {}
for f in sorted(acquisti, key=lambda x: x["data"]):
    for r in f["righe"]:
        if not r["qty"]:
            continue
        um = r["unita"] or "(non indicata)"
        k = (f["fornitore"], r["descrizione"], um)
        S = serie_s.get(k)
        if S is None:
            S = serie_s[k] = {"forn": f["fornitore"], "desc": r["descrizione"], "um": um,
                              "prod": r["prodotto"], "punti": {}, "euro": 0.0,
                              "righe": 0, "scontate": 0}
        eff = r["totale"] / r["qty"]
        S["punti"].setdefault(f["data"], []).append({
            "eff": eff, "dich": r["prezzo_unitario"], "qty": r["qty"],
            "num": f["numero"], "sdi": f["idSdi"],
        })
        if abs(r["qty"] * r["prezzo_unitario"] - r["totale"]) > max(0.02, abs(r["totale"]) * 0.005):
            S["scontate"] += 1
        S["euro"] += r["totale"]
        S["righe"] += 1

alert = []
serie_monodata = 0
for S in serie_s.values():
    date = sorted(S["punti"])
    if len(date) < 2:
        serie_monodata += 1
        continue
    # piu' righe nello stesso giorno = stesso acquisto spezzato: media PONDERATA
    def media(dd, S=S):
        v = S["punti"][dd]
        q = sum(x["qty"] for x in v)
        return (sum(x["eff"] * x["qty"] for x in v) / q) if q else None
    d_ini, d_fin = date[0], date[-1]
    p_ini, p_fin = media(d_ini), media(d_fin)
    if not p_ini or not p_fin:
        continue
    delta = (p_fin - p_ini) / p_ini * 100
    # D-100: nessuna soglia, come build_reale.js: esce ogni serie il cui prezzo e' cambiato
    # almeno di un centesimo in una qualunque data (anche 4 -> 6 -> 4), niente «da verificare».
    prezzi = [media(dd) for dd in date]
    prezzi = [p for p in prezzi if p]
    if max(prezzi) - min(prezzi) < 0.01:
        continue
    p_in, p_fi = S["punti"][d_ini], S["punti"][d_fin]
    alert.append({
        "prodotto": S["desc"], "fornitore": S["forn"], "unita": S["um"],
        "prezzo_iniziale": round(p_ini, 3), "prezzo_attuale": round(p_fin, 3),
        "data_iniziale": d_ini, "data": d_fin,
        "forniture": len(date), "euro_periodo": round(S["euro"], 2),
        "impatto_euro": round((p_fin - p_ini) / p_ini * S["euro"], 2),
        "scostamento_pct": round(delta, 1),
        "severita": "alta" if abs(delta) >= 18 else "media",
        "righe": S["righe"],
        "qty_iniziale": p_in[0]["qty"], "qty_attuale": p_fi[0]["qty"],
        "fattura_iniziale": p_in[0]["num"], "fattura_attuale": p_fi[0]["num"],
        "sdi_iniziale": p_in[0]["sdi"], "sdi_attuale": p_fi[0]["sdi"],
        "dich_iniziale": round(p_in[0]["dich"], 3), "dich_attuale": round(p_fi[0]["dich"], 3),
        "righe_scontate": S["scontate"],
        "um_mancante": S["um"] == "(non indicata)",
    })
# ordinamento per IMPATTO in euro, non per percentuale: un +60% su 30 EUR non
# merita una telefonata, un +9% su 12.000 EUR si'.
alert.sort(key=lambda x: -abs(x["impatto_euro"]))

# stesso prodotto/fornitore con UNITA' DIVERSE: serie separate (giusto), ma il
# fatto va dichiarato, altrimenti il cliente vede due righe uguali.
per_prodotto = {}
for S in serie_s.values():
    per_prodotto.setdefault((S["forn"], S["desc"]), set()).add(S["um"])
alert_um_multiple = [{"prodotto": desc, "fornitore": forn, "unita": sorted(ums)}
                     for (forn, desc), ums in per_prodotto.items() if len(ums) > 1]

serie_ok = [S for S in serie_s.values() if len(S["punti"]) >= 2]
MOSTRATI_ALERT = 14
alert_meta = {
    "metodo": "prezzo effettivo (totale/quantita) della prima fornitura vs ultima, "
              "stesso fornitore e stessa descrizione in fattura",
    "base_prezzo": "totale riga / quantita - sconti di riga inclusi",
    "serie_confrontabili": len(serie_ok),
    "serie_totali": len(serie_s),
    "serie_monodata": serie_monodata,
    "serie_con_sconti": len([S for S in serie_ok if S["scontate"] > 0]),
    "serie_um_mancante": len([S for S in serie_ok if S["um"] == "(non indicata)"]),
    "um_multiple": len(alert_um_multiple),
    "soglia_cambio_eur": 0.01, "soglia_alta_pct": 18,
    "periodo": {"da": START.isoformat(), "a": END.isoformat()},
    "tracciabilita_sdi_pct": (round(1000 * len([a for a in alert[:MOSTRATI_ALERT]
                                                if a["sdi_iniziale"] and a["sdi_attuale"]])
                                    / len(alert[:MOSTRATI_ALERT])) / 10) if alert else None,
}

# ---------------------------------------------------------------- magazzino
giacenze = {}
for f in acquisti:
    if f["data"] < (END - dt.timedelta(days=45)).isoformat():
        continue
    for r in f["righe"]:
        g = giacenze.setdefault(r["prodotto"], {"prodotto": r["prodotto"], "categoria": r["categoria"],
                                                "unita": r["unita"], "carico": 0.0, "valore": 0.0,
                                                "ultimo_lotto": "", "ultimo_carico": ""})
        g["carico"] += r["qty"]
        g["valore"] += r["totale"]
        g["ultimo_lotto"] = r["lotto"]
        g["ultimo_carico"] = f["data"]

magazzino = []
for g in giacenze.values():
    consumato = g["carico"] * random.uniform(0.72, 0.96)
    res = max(0.0, g["carico"] - consumato)
    magazzino.append({
        "prodotto": g["prodotto"], "categoria": g["categoria"], "unita": g["unita"],
        "giacenza": round(res, 2),
        "valore": round(res * (g["valore"] / g["carico"]) if g["carico"] else 0, 2),
        "ultimo_lotto": g["ultimo_lotto"], "ultimo_carico": g["ultimo_carico"],
        "copertura_gg": round(res / max(0.1, consumato / 45), 1),
    })
magazzino.sort(key=lambda x: -x["valore"])

# ---------------------------------------------------------------- budget
budget = {}
for k, v in COSTI_FISSI.items():
    budget[k] = round(v * 1.03, 2)

# ---------------------------------------------------------------- ricavi per referenza
# Il cliente chiede: "segmentare gli incassi per categorie e singola referenza,
# evidenziando il fatturato ed il relativo margine sui diversi centri di lavoro".
# Non esiste una fonte reale (serve il POS, D3): qui il fatturato mensile di ogni
# centro viene ripartito sul mix di menu di quel centro.
ric_mese_centro = {}
for r in ricavi:
    ric_mese_centro[(r["data"][:7], r["centro"])] = \
        ric_mese_centro.get((r["data"][:7], r["centro"]), 0.0) + r["imponibile"]

idx_mese = {m: i for i, m in enumerate(MESI_SERIE)}
referenze = []
for (ym, centro), fatt in sorted(ric_mese_centro.items()):
    i = idx_mese.get(ym)
    if i is None:
        continue
    piatti = [f for f in foodcost if f["centro"] == centro]
    if not piatti:
        continue
    pesi = [p["peso"] * p["wobble"][i] for p in piatti]
    tot_pesi = sum(pesi) or 1.0
    for p, w in zip(piatti, pesi):
        quota = fatt * w / tot_pesi
        if quota < 0.5:
            continue
        qty = quota / p["prezzo_vendita"]
        referenze.append({
            "ym": ym, "centro": centro, "piatto": p["piatto"],
            "cat_menu": p["cat_menu"],
            "qty": round(qty, 1),
            "fatturato": round(quota, 2),
            "margine": round(qty * p["margine_eur"], 2),
        })

# ---------------------------------------------------------------- payload
payload = {
    "meta": {
        "locale": "Meduza", "citta": "Bisceglie",
        "generato": dt.datetime.now().isoformat(timespec="seconds"),
        "periodo": {"da": START.isoformat(), "a": END.isoformat()},
        "avviso": "DATI SINTETICI DIMOSTRATIVI - nessun dato reale del locale",
    },
    "centri": CENTRI,
    "centro_cfg": {k: {"margine": v["margine"], "ticket": v["ticket"]} for k, v in CENTRO_CFG.items()},
    "ricavi": ricavi,
    "acquisti": acquisti,
    "costi_fissi": COSTI_FISSI,
    "fissi_class": FISSI_CLASS,
    "budget": budget,
    "foodcost": foodcost,
    "alert_prezzi": alert[:MOSTRATI_ALERT],
    "alert_meta": alert_meta,
    "alert_um_multiple": alert_um_multiple,
    "alert_troncati": {"totali": len(alert), "mostrati": len(alert[:MOSTRATI_ALERT])},
    "magazzino": magazzino[:18],
    "camerieri": CAMERIERI,
    "referenze": referenze,
    "mesi": MESI_SERIE,
    # config di produzione inline: il cruscotto fa girare il motore VERO su questi
    # dati, non una copia semplificata. Cosi' la coda a schermo e' quella reale.
    "tassonomia": TASSONOMIA,
    "conti": CONTI,
}

# ---- build HTML: dati INLINE (file:// blocca fetch, deve aprirsi a doppio click)
tpl = (ROOT / "src" / "cruscotto.html").read_text(**UTF8)
html = tpl.replace("/*__DATA__*/null", json.dumps(payload, ensure_ascii=False, separators=(",", ":")))

# Usa l'ordine canonico del client condiviso con il guscio autenticato.
app_js = subprocess.run(
    ["node", "-e", "const { appJs } = require('./scripts/bundle.js'); process.stdout.write(appJs(process.cwd()));"],
    cwd=ROOT,
    check=True,
    capture_output=True,
    encoding="utf-8",
).stdout
if "/*__APP__*/" not in html:
    sys.exit("ERRORE: placeholder /*__APP__*/ assente in src/cruscotto.html")
html = html.replace("/*__APP__*/", app_js)
if ANTEPRIMA:
    if "/*__BOOT__*/" not in html:
        sys.exit("ERRORE: placeholder /*__BOOT__*/ assente in src/cruscotto.html")
    html = html.replace("/*__BOOT__*/", r"""
window.MEDUZA_DESIGN_PREVIEW = true;
(function () {
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async function (input, init = {}) {
    const requestUrl = typeof input === "string" ? input : (input && input.url) || String(input);
    if (!new URL(requestUrl, window.location.href).pathname.startsWith("/api/"))
      return nativeFetch(input, init);
    const method = String(init.method || (input && input.method) || "GET").toUpperCase();
    const inLettura = method === "GET" || method === "HEAD";
    const dati = inLettura
      ? { schede: [], totale: 0, righe: [] }
      : { errore: "API disattivate nell'anteprima di design." };
    const testo = JSON.stringify(dati);
    return {
      ok: inLettura,
      status: inLettura ? 200 : 503,
      headers: { get: nome => nome.toLowerCase() === "content-type" ? "application/json; charset=utf-8" : null },
      json: async () => dati,
      text: async () => testo,
      clone() { return this; },
    };
  };
})();
""")

print(f"ricavi........ {len(ricavi):>6} righe")
print(f"fatture....... {len(acquisti):>6}")
print(f"righe acquisto {sum(len(f['righe']) for f in acquisti):>6}")
print(f"alert prezzi.. {len(alert):>6} (mostrati {len(payload['alert_prezzi'])})")
print(f"food cost..... {len(foodcost):>6} piatti")
print(f"magazzino..... {len(magazzino):>6} referenze")

if ANTEPRIMA:
    out_html = ROOT / "private" / "preview.html"
    peso = len(html.encode("utf-8"))
    if peso > 4.4 * 1024 * 1024:
        sys.exit(f"ANTEPRIMA troppo grande per la risposta serverless: {peso / 1048576:.2f} MB")
    out_html.parent.mkdir(parents=True, exist_ok=True)
    out_html.write_text(html, **UTF8_OUT)
    print(f"ANTEPRIMA HTML {peso / 1024:.0f} KB  -> {out_html} (dati sintetici)")
else:
    (ROOT / "data").mkdir(exist_ok=True)
    out_json = ROOT / "data" / "meduza.json"
    out_json.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), **UTF8_OUT)
    (ROOT / "dist").mkdir(exist_ok=True)
    out_html = ROOT / "dist" / "meduza-cruscotto.html"
    out_html.write_text(html, **UTF8_OUT)
    print(f"JSON.......... {out_json.stat().st_size/1024:.0f} KB")
    print(f"HTML.......... {out_html.stat().st_size/1024:.0f} KB  -> {out_html}")
