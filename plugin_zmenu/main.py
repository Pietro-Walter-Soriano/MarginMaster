"""
iammi ZMenu Plugin
Servizio Windows che legge le vendite dal database SQL Server di ZMenu
e li invia, una volta al giorno all'orario configurato, a una o due destinazioni:
  - MarginMaster (/api/zmenu, chiave per locale)  -> file zmenu.ini (dati GREZZI delle tabelle di ZMenu)
  - iammi (come prima)                            -> sezione [iammi] di config.ini (solo le vendite)
Ogni destinazione ha il suo stato (ultimo giorno inviato): se una e' ferma, l'altra va avanti.
config.ini (database del PC, iammi) NON si tocca mai: l'indirizzo e la chiave di MarginMaster stanno in zmenu.ini.

Uso:
    python main.py run             -- avvio in primo piano (test/debug)
    python main.py run-once        -- scarico singolo di ieri e uscita
    python main.py run-once --dry-run  -- mostra JSON senza inviare
    python main.py test-db         -- testa connessione al database
    python main.py test-api        -- testa le chiavi delle destinazioni attive
    python main.py zmenu-ora       -- invia SUBITO struttura, anagrafiche e ieri a MarginMaster e mostra cosa e' arrivato
    python main.py storico         -- programma il recupero di TUTTO lo storico: lo fa il servizio di notte (storico --ora = subito, a mano)
    python main.py install         -- installa come servizio Windows
    python main.py start           -- avvia il servizio Windows
    python main.py stop            -- ferma il servizio Windows
    python main.py remove          -- rimuove il servizio Windows
"""

from __future__ import annotations

import configparser
import hashlib
import json
import logging
import re
import sys
import time
import traceback
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from decimal import Decimal
from datetime import date, datetime, timedelta
from pathlib import Path

try:
    from zoneinfo import ZoneInfo
except ImportError:
    from backports.zoneinfo import ZoneInfo

# Timezone italiana: gestisce automaticamente ora solare (+01:00) e legale (+02:00).
# Su Windows richiede il pacchetto "tzdata" (vedi requirements.txt).
TZ_ITALIA = ZoneInfo("Europe/Rome")

# ---------------------------------------------------------------------------
# Configurazione
# ---------------------------------------------------------------------------

SCRIPT_DIR = Path(sys.executable if getattr(sys, "frozen", False) else __file__).resolve().parent
CONFIG_PATH = SCRIPT_DIR / "config.ini"
LOG_PATH = SCRIPT_DIR / "service.log"
STATE_PATH = SCRIPT_DIR / "last_sync.txt"                    # iammi (nome storico, non si cambia)
ZMENU_PATH = SCRIPT_DIR / "zmenu.ini"                         # MarginMaster: indirizzo e chiave (facoltativo)
STATE_ZM_PATH = SCRIPT_DIR / "last_sync_zmenu.txt"
STATE_SERVER_PATH = SCRIPT_DIR / "last_sync_server.txt"      # seconda destinazione MarginMaster (il server nuovo): stato suo
USER_AGENT = "MarginMaster-ZMenu-Plugin/2"                     # Cloudflare (davanti al server) rifiuta "Python-urllib" con un 403 (errore 1010)
STORICO_RICHIESTO_PATH = SCRIPT_DIR / "storico_richiesto.txt"       # c'e' = lo storico va recuperato di notte; lo toglie il servizio quando ha finito
STORICO_ORE_NOTTE = 3                                              # al massimo 3 ore per notte, dopo lo scarico di ieri; il giorno dopo riprende
STATE_STORICO_PATH = SCRIPT_DIR / "last_sync_storico.txt"       # il recupero dello storico ha il suo stato: non tocca l'invio di ogni giorno


def carica_config() -> dict:
    """Legge config.ini e restituisce un dizionario con tutte le impostazioni."""
    cfg = configparser.ConfigParser()
    if not CONFIG_PATH.exists():
        raise FileNotFoundError(f"File di configurazione non trovato: {CONFIG_PATH}")
    cfg.read(CONFIG_PATH, encoding="utf-8-sig")
    # zmenu.ini: file a parte, cosi' config.ini del PC (password del database, iammi) non si sovrascrive quando si aggiorna la cartella.
    zm = configparser.ConfigParser(interpolation=None)   # la chiave puo' contenere % e simboli: niente interpolazione
    if ZMENU_PATH.exists():
        zm.read(ZMENU_PATH, encoding="utf-8-sig")
    return {
        "db_server": cfg.get("database", "server"),
        "db_database": cfg.get("database", "database"),
        "db_username": cfg.get("database", "username", fallback=""),
        "db_password": cfg.get("database", "password", fallback=""),
        "base_url": cfg.get(
            "iammi",
            "base_url",
            fallback="https://europe-west3-restau-2a54f.cloudfunctions.net/ristorandro",
        ),
        "ristorante_id": cfg.get("iammi", "ristorante_id", fallback=""),
        "password": cfg.get("iammi", "password", fallback=""),
        "zm_url": zm.get("zmenu", "url", fallback="").strip(),
        "zm_key": zm.get("zmenu", "chiave", fallback="").strip(),
        # [server]: seconda destinazione (es. il server nuovo). Senza chiave usa quella di [zmenu].
        "srv_url": zm.get("server", "url", fallback="").strip(),
        "srv_key": (zm.get("server", "chiave", fallback="").strip() or zm.get("zmenu", "chiave", fallback="").strip()),
        "zm_extra": [t.strip() for t in zm.get("zmenu", "tabelle_extra", fallback="").split(",") if t.strip()],
        "zm_giorni": int(zm.get("zmenu", "giorni_iniziali", fallback="30")),
        "zm_max_righe": int(zm.get("zmenu", "max_righe_anagrafica", fallback="20000")),
        "run_time": cfg.get("service", "run_time", fallback="05:00"),
        "log_level": cfg.get("service", "log_level", fallback="INFO"),
        "backfill_giorni": int(cfg.get("service", "backfill_giorni", fallback="30")),
        "batch_size": int(cfg.get("service", "batch_size", fallback="100")),
    }


def setup_logging(config: dict) -> None:
    """Configura il logging su console e file."""
    level = getattr(logging, config.get("log_level", "INFO").upper(), logging.INFO)
    handlers: list[logging.Handler] = [logging.StreamHandler(sys.stdout)]
    try:
        handlers.append(logging.FileHandler(LOG_PATH, encoding="utf-8"))
    except Exception:
        pass
    logging.basicConfig(
        level=level,
        format="%(asctime)s [%(levelname)s] %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
        handlers=handlers,
        force=True,
    )


# ---------------------------------------------------------------------------
# Strutture dati
# ---------------------------------------------------------------------------

@dataclass
class RigaTransazione:
    id_transazione: int
    data_transazione: datetime
    id_articolo: int
    codice_articolo: str
    descrizione_articolo: str
    qty: float
    prezzo_lordo_iva: float   # totale riga con IVA (0 se riga causale/sconto)
    prezzo_netto_iva: float   # totale riga senza IVA (0 se riga causale/sconto)
    importo_totale: float     # transactions.total_amount (identico per tutte le righe della transazione)


@dataclass
class Transazione:
    id_transazione: int
    data: datetime
    importo_totale: float
    righe: list[RigaTransazione] = field(default_factory=list)


# ---------------------------------------------------------------------------
# Query SQL (basata su ZMenu - Vendite.sql, parametrizzata per data)
# ---------------------------------------------------------------------------

_QUERY_VENDITE = """
WITH CTESaleTavoli AS (
    SELECT
        rh.code        AS hall_num,
        rh.description AS sala,
        rt.code        AS table_num,
        rt.description AS tavolo
    FROM restaurant_halls rh
    LEFT JOIN restaurant_tables rt ON rh.id = rt.hall_id
)
SELECT
    transactions.trans_date                                             AS DataTransazione
    , transactions.id                                                   AS idTransazione
    , trans_articles.article_id                                         AS idArticolo
    , articles.code                                                     AS CodiceArticolo
    , articles.description                                              AS DescrizioneArticolo
    , trans_articles.qty_weight                                         AS QTY
    , CASE WHEN trans_articles.causal_id IS NULL
           THEN trans_articles.price
           ELSE 0
      END                                                               AS PrezzoLordoIVA
    , CASE WHEN trans_articles.causal_id IS NULL
           THEN CAST(trans_articles.price / (1 + (trans_articles.vat_percent / 100)) AS DECIMAL(10,5))
           ELSE 0
      END                                                               AS PrezzoNettoIVA
    , transactions.total_amount                                         AS ImportoTotale
FROM trans_articles
JOIN transactions ON trans_articles.transaction_id = transactions.id
JOIN articles ON trans_articles.article_id = articles.id
LEFT JOIN trans_tables ON transactions.id = trans_tables.transaction_id
LEFT JOIN CTESaleTavoli ON trans_tables.hall_num = CTESaleTavoli.hall_num
    AND trans_tables.table_num = CTESaleTavoli.table_num
WHERE
    transactions.trans_date >= ?
    AND transactions.trans_date < ?
    AND transactions.delete_operator_id IS NULL
    AND trans_articles.delete_operator_id IS NULL
ORDER BY transactions.id, trans_articles.article_id
"""


# ---------------------------------------------------------------------------
# Database — lettura tramite pyodbc (SQL Server)
# ---------------------------------------------------------------------------

def _build_conn_str(config: dict) -> str:
    """Costruisce la connection string pyodbc per SQL Server."""
    server = config["db_server"]
    database = config["db_database"]
    username = config.get("db_username", "")
    password = config.get("db_password", "")

    base = f"DRIVER={{SQL Server}};SERVER={server};DATABASE={database};"
    if username:
        # Wrap credentials in {} to safely handle special characters (;, =, {, }) in ODBC strings
        safe_uid = username.replace("}", "}}")
        safe_pwd = password.replace("}", "}}")
        return base + f"UID={{{safe_uid}}};PWD={{{safe_pwd}}};"
    return base + "Trusted_Connection=yes;"


def leggi_vendite(config: dict, data_inizio: date, data_fine: date) -> list[Transazione]:
    """
    Legge le transazioni ZMenu per il range [data_inizio, data_fine).
    Restituisce una lista di Transazione, ognuna con le sue righe articolo.
    """
    import pyodbc  # noqa: PLC0415

    conn_str = _build_conn_str(config)
    conn = pyodbc.connect(conn_str)
    try:
        cursor = conn.cursor()
        cursor.execute(_QUERY_VENDITE, (data_inizio.strftime("%Y%m%d"), data_fine.strftime("%Y%m%d")))

        transazioni: dict[int, Transazione] = {}

        for row in cursor.fetchall():
            data_val = row[0]
            if isinstance(data_val, str):
                for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%m/%d/%Y %H:%M:%S"):
                    try:
                        data_val = datetime.strptime(data_val.strip(), fmt)
                        break
                    except ValueError:
                        continue
            if not isinstance(data_val, datetime):
                if isinstance(data_val, date):
                    data_val = datetime(data_val.year, data_val.month, data_val.day)
                else:
                    continue

            id_trans = int(row[1])
            riga = RigaTransazione(
                id_transazione=id_trans,
                data_transazione=data_val,
                id_articolo=int(row[2] or 0),
                codice_articolo=str(row[3] or ""),
                descrizione_articolo=str(row[4] or ""),
                qty=float(row[5] or 0),
                prezzo_lordo_iva=float(row[6] or 0),
                prezzo_netto_iva=float(row[7] or 0),
                importo_totale=float(row[8] or 0),
            )

            if id_trans not in transazioni:
                transazioni[id_trans] = Transazione(
                    id_transazione=id_trans,
                    data=data_val,
                    importo_totale=riga.importo_totale,
                )
            transazioni[id_trans].righe.append(riga)

        return list(transazioni.values())
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Conversione JSON (stesso formato del plugin posmaster / ristorandro)
# ---------------------------------------------------------------------------

def transazione_a_json(t: Transazione) -> dict:
    """Converte una Transazione nel formato JSON richiesto dall'endpoint iammi."""
    # Le date in ZMenu sono in ora locale italiana: si attacca il fuso Europe/Rome
    # invece di etichettarle erroneamente come UTC ("Z").
    data_iso = t.data.replace(tzinfo=TZ_ITALIA).isoformat(timespec="milliseconds")

    sale_items = []
    for r in t.righe:
        qty = float(r.qty or 0)
        cost = round(r.prezzo_lordo_iva / qty, 4) if qty else 0.0
        sale_items.append(
            {
                "itemId": r.codice_articolo,
                "quantity": qty,
                "cost": cost,
                "name": r.descrizione_articolo,
            }
        )

    net_amount = round(sum(r.prezzo_netto_iva for r in t.righe), 2)

    return {
        "id": str(t.id_transazione),
        "date": data_iso,
        "saleItems": sale_items,
        "netAmount": net_amount,
        "finalAmount": round(t.importo_totale, 2),
        "openAt": data_iso,
        "closedAt": data_iso,
    }


# ---------------------------------------------------------------------------
# Client iammi (identico al plugin posmaster)
# ---------------------------------------------------------------------------

class IammiClient:
    """Client HTTP per l'API iammi con gestione automatica del token."""

    def __init__(self, ristorante_id: str, password: str, base_url: str) -> None:
        self._ristorante_id = ristorante_id
        self._password = password
        self._base_url = base_url.rstrip("/")
        self._bearer_token: str | None = None
        self._refresh_token: str | None = None
        self._expires_at: float = 0.0

    def _request(self, method: str, path: str, body=None, auth: str | None = None) -> dict:
        url = f"{self._base_url}{path}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(url, data=data, method=method)
        if data is not None:
            req.add_header("Content-Type", "application/json")
        if auth:
            req.add_header("Authorization", f"Bearer {auth}")
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"HTTP {e.code} su {path}: {err_body}") from e

    def _login(self) -> None:
        logging.info("iammi: login in corso...")
        resp = self._request(
            "POST",
            "/auth",
            body={"ristoranteId": self._ristorante_id, "token": self._password},
        )
        data = resp["data"]
        self._bearer_token = data["bearerToken"]
        self._refresh_token = data["refreshToken"]
        self._expires_at = time.time() + data["expiresIn"] - 30
        logging.info("iammi: login OK, token valido per %ds.", data["expiresIn"])

    def _refresh(self) -> None:
        logging.info("iammi: rinnovo token in corso...")
        try:
            resp = self._request("POST", "/refreshtoken", auth=self._refresh_token)
            data = resp["data"]
            self._bearer_token = data["bearerToken"]
            self._refresh_token = data["refreshToken"]
            self._expires_at = time.time() + data["expiresIn"] - 30
            logging.info("iammi: token rinnovato.")
        except RuntimeError as exc:
            if "HTTP 401" in str(exc):
                logging.warning("iammi: refresh token scaduto, nuovo login...")
                self._login()
            else:
                raise

    def _ensure_token(self) -> None:
        if self._bearer_token is None:
            self._login()
        elif time.time() >= self._expires_at:
            self._refresh()

    def invia_vendite(self, vendite: list[dict], batch_size: int = 100) -> None:
        """Invia una lista di vendite a POST /sales in batch, con retry automatico su 401."""
        totale = len(vendite)
        inviati = 0
        for i in range(0, totale, batch_size):
            lotto = vendite[i : i + batch_size]
            num_lotto = i // batch_size + 1
            num_lotti = (totale + batch_size - 1) // batch_size
            logging.info(
                "iammi: invio lotto %d/%d (%d vendite)...", num_lotto, num_lotti, len(lotto)
            )
            self._ensure_token()
            try:
                self._request("POST", "/sales", body=lotto, auth=self._bearer_token)
            except RuntimeError as exc:
                if "HTTP 401" in str(exc):
                    logging.warning("iammi: token non valido, rinnovo e riprovo...")
                    self._refresh()
                    self._request("POST", "/sales", body=lotto, auth=self._bearer_token)
                else:
                    raise
            inviati += len(lotto)
        logging.info("iammi: %d vendite inviate con successo (%d lotti).", inviati, num_lotti if totale else 0)


# ---------------------------------------------------------------------------
# ZMenu -> MarginMaster: i dati GREZZI della cassa
# ---------------------------------------------------------------------------
# Non sappiamo ancora quali dati servono, quindi non si interpreta niente: si manda (1) com'e' fatto il database di ZMenu
# (tabelle, colonne, numero di righe, 3 righe di esempio), (2) le anagrafiche intere, (3) giorno per giorno le tabelle delle vendite.
# Ogni riga parte come {colonna: valore}. I valori che sembrano riservati (password, carte, IBAN, e-mail, telefoni, indirizzi...)
# vengono sostituiti da "***" PRIMA di uscire dal PC.

NOME_OK = re.compile(r"^[A-Za-z0-9_.]{1,80}$")
SENSIBILE = re.compile(
    r"pass|pwd|secret|token|iban|card|carta|cvv|(^|_)pin($|_)|mail|phone|telefon|cellul|mobile|indirizz|address|fiscal|codfisc|surname|cognome",
    re.I,
)
# SOLO le tabelle che MarginMaster legge davvero (Scontrini e Stats). Scelta del 18/11: via tavoli, gruppi, reparti di produzione e pagamenti.
# Per riaggiungerne una: scriverla qui (anagrafica) o in TABELLE_GIORNO (vendite), e lanciare AGGIORNA.bat.
ANAGRAFICA_BASE = [
    "articles", "restaurant_halls",
    # i nomi che leggono i numeri delle righe (approvati da Walter il 04/11, operatori compresi): sono tabelle piccole
    "operators", "foxmenu_time_slots", "foxmenu_service_types", "transaction_causals",
]
# COLONNE CHE NON SI SCARICANO PIU' (sezione «Dati ZMenu», scelte di Tony del 17/11: «Non serve»). Si tolgono QUI, sul PC, prima che
# escano dal locale; il server le scarta comunque (api/_rotte/zmenu.js: COLONNE). Per riaverle: toglierle da qui E dal server, poi AGGIORNA.bat.
ESCLUDI_COLONNE = {
    "transactions": {
        "tax_amount", "total_expenses", "notprinted_amount",          # importi, IVA e servizio
        "pricelevel_id",                                              # sconti, promozioni e prezzi cambiati
    },
    "trans_articles": {
        "taxable_amount", "vat_id", "service", "service_percent", "subsidized_amount",                       # importi, IVA e servizio
        "promotion_discount", "reference_price", "pricelevel_unit_price", "price_overridden",
        "price_modification_causal_id",                                                                      # sconti, promozioni e prezzi cambiati
        "foxmenu_course_order", "menu_id", "menu_order_num", "foxmenu_combo_id",                             # portata e menu
        "addition_article_hash_code", "supplement_article_hash_code",                                        # aggiunte e supplementi
    },
    "articles": {
        "addition_article_id", "is_addition", "is_supplement", "is_container", "non_food",                    # aggiunte, supplementi, contenitori
        "conservation_days", "traceable", "no_discount",                                                     # conservazione e tracciabilita'
    },
}
# Le decodifiche piccole di cui serve solo id e nome (scelta «altri dati: non serve»): di queste si manda SOLO questo.
SOLO_COLONNE = {
    "foxmenu_service_types": {"id", "description"},
    "transaction_causals": {"id", "description"},
}
TABELLE_GIORNO = {
    "transactions": "SELECT * FROM transactions WHERE trans_date >= ? AND trans_date < ?",
    "trans_articles": (
        "SELECT ta.* FROM trans_articles ta JOIN transactions t ON ta.transaction_id = t.id "
        "WHERE t.trans_date >= ? AND t.trans_date < ?"
    ),
    "trans_tables": (
        "SELECT tt.* FROM trans_tables tt JOIN transactions t ON tt.transaction_id = t.id "
        "WHERE t.trans_date >= ? AND t.trans_date < ?"
    ),
}
_SQL_TABELLE = (
    "SELECT s.name, t.name, SUM(p.rows) FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id "
    "JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1) "
    "GROUP BY s.name, t.name ORDER BY s.name, t.name"
)
_SQL_COLONNE = (
    "SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, IS_NULLABLE "
    "FROM INFORMATION_SCHEMA.COLUMNS ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION"
)
_SQL_PK = (
    "SELECT kcu.TABLE_SCHEMA, kcu.TABLE_NAME, kcu.COLUMN_NAME FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc "
    "JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME AND tc.TABLE_SCHEMA = kcu.TABLE_SCHEMA "
    "WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY' ORDER BY kcu.TABLE_NAME, kcu.ORDINAL_POSITION"
)
MAX_BYTE_RICHIESTA = 1_500_000   # il server ne accetta 4 MB: si resta ben sotto
MAX_RIGHE_RICHIESTA = 500


def _valore(v, max_testo: int = 2000):
    """Un valore di SQL Server in qualcosa che JSON sa scrivere."""
    if v is None or isinstance(v, (bool, int)):
        return v
    if isinstance(v, float):
        return v if v == v and v not in (float("inf"), float("-inf")) else str(v)
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if isinstance(v, (bytes, bytearray)):
        return f"<binario {len(v)} byte>"
    return str(v)[:max_testo]


def _nome_tabella(schema: str, nome: str) -> str:
    return nome if schema == "dbo" else f"{schema}.{nome}"


def _sql_tabella(nome: str) -> str:
    """dbo.articles -> [dbo].[articles]. Il nome e' gia' passato da NOME_OK: niente caratteri strani."""
    if "." in nome:
        schema, tab = nome.split(".", 1)
        return f"[{schema}].[{tab}]"
    return f"[{nome}]"


def _maschera(dati: dict) -> dict:
    return {c: ("***" if v is not None and SENSIBILE.search(c) else v) for c, v in dati.items()}


def _righe(cursor, chiavi_primarie: list[str], max_testo: int = 2000, escludi=(), solo=None) -> list[dict]:
    """Le righe di un cursore gia' eseguito -> [{chiave, dati}]. La chiave e' la chiave primaria della tabella;
    senza, e' l'impronta del contenuto (con un contatore, cosi' due righe identiche non diventano una)."""
    colonne = [d[0] for d in cursor.description]
    visti: dict[str, int] = {}
    out: list[dict] = []
    for r in cursor.fetchall():
        conv = {c: _valore(v, max_testo) for c, v in zip(colonne, r)}
        if chiavi_primarie and all(k in conv for k in chiavi_primarie):
            chiave = "|".join(str(conv[k]) for k in chiavi_primarie)
        else:
            h = hashlib.sha1(json.dumps(conv, sort_keys=True, default=str).encode("utf-8")).hexdigest()[:24]
            visti[h] = visti.get(h, 0) + 1
            chiave = f"{h}#{visti[h]}"
        # la chiave e' calcolata sulla riga intera (resta uguale a quella gia' conservata); le colonne escluse non escono
        out.append({"chiave": chiave[:200], "dati": _maschera({c: v for c, v in conv.items() if c not in escludi and (solo is None or c in solo)})})
    return out


def _spezza(righe: list[dict]) -> list[list[dict]]:
    """Divide in richieste che stanno sotto il limite del server (righe e byte)."""
    pezzi: list[list[dict]] = []
    corrente: list[dict] = []
    peso = 0
    for r in righe:
        p = len(json.dumps(r, ensure_ascii=False))
        if corrente and (len(corrente) >= MAX_RIGHE_RICHIESTA or peso + p > MAX_BYTE_RICHIESTA):
            pezzi.append(corrente)
            corrente, peso = [], 0
        corrente.append(r)
        peso += p
    if corrente:
        pezzi.append(corrente)
    return pezzi


def _manca_tabella(exc: Exception) -> bool:
    """La tabella non esiste in questa versione di ZMenu (SQL Server 208 / SQLSTATE 42S02): si salta, non e' un guasto."""
    t = str(exc)
    return "42S02" in t or "Invalid object name" in t or "Nome di oggetto non valido" in t


def _connetti(config: dict):
    import pyodbc  # noqa: PLC0415

    return pyodbc.connect(_build_conn_str(config))


def _chiavi_primarie(conn) -> dict[str, list[str]]:
    pk: dict[str, list[str]] = {}
    try:
        cur = conn.cursor()
        cur.execute(_SQL_PK)
        for schema, tab, col in cur.fetchall():
            pk.setdefault(_nome_tabella(schema, tab), []).append(col)
    except Exception as exc:   # senza chiavi primarie le righe si identificano dal contenuto (funziona uguale)
        logging.warning("Chiavi primarie non leggibili (%s): uso l'impronta del contenuto.", str(exc)[:120])
    return pk


def leggi_struttura(config: dict) -> list[dict]:
    """Com'e' fatto il database di ZMenu: per ogni tabella colonne, numero di righe e 3 righe di esempio."""
    conn = _connetti(config)
    try:
        cur = conn.cursor()
        cur.execute(_SQL_COLONNE)
        colonne: dict[str, list[dict]] = {}
        for schema, tab, col, tipo, lung, nullo in cur.fetchall():
            colonne.setdefault(_nome_tabella(schema, tab), []).append(
                {"nome": col, "tipo": tipo, "lunghezza": lung, "nullable": nullo == "YES"}
            )
        try:
            cur.execute(_SQL_TABELLE)
            elenco = [(_nome_tabella(s, t), int(n or 0)) for s, t, n in cur.fetchall()]
        except Exception as exc:   # senza il permesso di leggere sys.*: si perde solo il conteggio righe
            logging.warning("Conteggio righe non disponibile (%s): uso l'elenco delle colonne.", str(exc)[:120])
            elenco = [(nome, None) for nome in colonne]
        out: list[dict] = []
        saltate = 0
        utili = set(ANAGRAFICA_BASE) | set(TABELLE_GIORNO) | set(config.get("zm_extra", []))
        for nome, n in elenco:
            if nome not in utili:          # le centinaia di altre tabelle di ZMenu NON escono dal PC, nemmeno come struttura
                continue
            if not NOME_OK.match(nome):
                saltate += 1
                continue
            campione: list[dict] = []
            try:
                c2 = conn.cursor()
                c2.execute(f"SELECT TOP 3 * FROM {_sql_tabella(nome)}")
                campione = [r["dati"] for r in _righe(c2, [], 200)]
            except Exception as exc:  # una tabella illeggibile non ferma le altre
                logging.warning("Campione di %s non letto: %s", nome, str(exc)[:120])
            out.append({"tabella": nome, "colonne": colonne.get(nome, []), "righe_n": n, "campione": campione})
        if saltate:
            logging.warning("%d tabelle con nomi non ammessi sono state saltate.", saltate)
        return out
    finally:
        conn.close()


def leggi_anagrafica(config: dict, nome: str) -> "list[dict] | None":
    """Tutte le righe di una tabella piccola (fino a zm_max_righe). None = la tabella non esiste in questo ZMenu."""
    if not NOME_OK.match(nome):
        logging.warning("Tabella %r non ammessa (solo lettere, cifre, _ e .): saltata.", nome)
        return None
    conn = _connetti(config)
    try:
        pk = _chiavi_primarie(conn).get(nome, [])
        cur = conn.cursor()
        try:
            cur.execute(f"SELECT TOP {int(config.get('zm_max_righe', 20000))} * FROM {_sql_tabella(nome)}")
        except Exception as exc:
            if _manca_tabella(exc):
                logging.warning("Tabella %s non presente in questo ZMenu: saltata.", nome)
                return None
            raise
        return _righe(cur, pk, escludi=ESCLUDI_COLONNE.get(nome, ()), solo=SOLO_COLONNE.get(nome))
    finally:
        conn.close()


def raccogli_giorno(config: dict, giorno: date) -> dict[str, list[dict]]:
    """Le righe grezze delle tabelle delle vendite per `giorno`."""
    inizio, fine = giorno.strftime("%Y%m%d"), (giorno + timedelta(days=1)).strftime("%Y%m%d")
    conn = _connetti(config)
    try:
        pk = _chiavi_primarie(conn)
        out: dict[str, list[dict]] = {}
        for tab, sql in TABELLE_GIORNO.items():
            cur = conn.cursor()
            try:
                cur.execute(sql, (inizio, fine))
            except Exception as exc:
                if _manca_tabella(exc):
                    logging.warning("Tabella %s non presente in questo ZMenu: saltata.", tab)
                    continue
                raise
            out[tab] = _righe(cur, pk.get(tab, []), escludi=ESCLUDI_COLONNE.get(tab, ()))
        return out
    finally:
        conn.close()


class ZMenuClient:
    """Client per /api/zmenu di MarginMaster. Niente login: una chiave per locale, sempre nell'intestazione."""

    def __init__(self, url: str, chiave: str) -> None:
        self._base = url.rstrip("/")
        self._chiave = chiave

    def _request(self, method: str, body=None, query: str = "") -> dict:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        req = urllib.request.Request(f"{self._base}/api/zmenu{query}", data=data, method=method)
        req.add_header("Authorization", f"Bearer {self._chiave}")
        req.add_header("User-Agent", USER_AGENT)
        if data is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"HTTP {e.code} su /api/zmenu: {err_body}") from e

    def verifica(self) -> str:
        """Prova la chiave: restituisce il locale a cui la chiave da' accesso."""
        return self._request("GET").get("locale", "?")

    def riepilogo(self) -> list[dict]:
        return self._request("GET", query="?vedi=riepilogo").get("tabelle", [])

    def invia_struttura(self, tabelle: list[dict]) -> None:
        for i in range(0, len(tabelle), 100):
            self._request("POST", {"tipo": "struttura", "tabelle": tabelle[i : i + 100]})
        logging.info("zmenu: struttura di %d tabelle inviata.", len(tabelle))

    def invia_dati(self, tabella: str, lotto: str, righe: list[dict]) -> None:
        """Manda le righe di (tabella, lotto). La prima richiesta azzera il lotto: rimandare un giorno lo rifa' da zero."""
        for i, pezzo in enumerate(_spezza(righe) or [[]]):
            self._request("POST", {"tipo": "dati", "tabella": tabella, "lotto": lotto, "azzera": i == 0, "righe": pezzo})
        logging.info("zmenu: %s [%s]: %d righe inviate.", tabella, lotto, len(righe))


def invia_struttura_e_anagrafica(config: dict, dest: "Destinazione") -> bool:
    """Struttura del database e anagrafiche intere. Si rifanno a ogni giro: sono piccole, e cambiano (un articolo nuovo)."""
    try:
        dest.client.invia_struttura(leggi_struttura(config))
    except Exception:
        logging.error("[zmenu] Errore struttura:\n%s", traceback.format_exc().strip())
        return False
    # Un'anagrafica illeggibile (tipo di colonna strano, permessi) non ferma le altre ne' i giorni: si segnala e si va avanti.
    for tab in dict.fromkeys(ANAGRAFICA_BASE + list(config.get("zm_extra", []))):
        try:
            righe = leggi_anagrafica(config, tab)
            if righe is not None:
                dest.client.invia_dati(tab, "anagrafica", righe)
        except Exception:
            logging.error("[zmenu] Anagrafica %s non inviata:\n%s", tab, traceback.format_exc().strip())
    return True


def esegui_scarico_zmenu(config: dict, giorno: date, dest: "Destinazione") -> bool:
    logging.info("[zmenu] Scarico dei dati grezzi del %s...", giorno.strftime("%Y-%m-%d"))
    try:
        dati = raccogli_giorno(config, giorno)
    except Exception:
        logging.error("Errore durante la lettura del database:\n%s", traceback.format_exc().strip())
        return False
    try:
        for tab, righe in dati.items():
            dest.client.invia_dati(tab, giorno.isoformat(), righe)
    except Exception:
        logging.error("[zmenu] Errore durante l'invio:\n%s", traceback.format_exc().strip())
        return False
    return True


# ---------------------------------------------------------------------------
# Destinazioni: dove vanno i dati. Ognuna ha il suo stato (ultimo giorno inviato),
# cosi' una destinazione ferma non blocca l'altra e non fa perdere giorni a nessuna.
# ---------------------------------------------------------------------------

@dataclass
class Destinazione:
    nome: str
    stato: Path
    client: object


def destinazioni(config: dict) -> list[Destinazione]:
    """Le destinazioni attive: MarginMaster (zmenu.ini) e/o iammi (config.ini)."""
    out: list[Destinazione] = []
    if config.get("zm_url") and config.get("zm_key"):
        out.append(Destinazione("zmenu", STATE_ZM_PATH, ZMenuClient(config["zm_url"], config["zm_key"])))
    if config.get("srv_url") and config.get("srv_key"):
        # Prima volta del server: parte da dove e' arrivata l'altra destinazione (lo storico lo ha gia'), non da 30 giorni fa.
        if not STATE_SERVER_PATH.exists() and STATE_ZM_PATH.exists():
            try:
                STATE_SERVER_PATH.write_text(STATE_ZM_PATH.read_text())
            except OSError:
                pass
        out.append(Destinazione("server", STATE_SERVER_PATH, ZMenuClient(config["srv_url"], config["srv_key"])))
    if config.get("ristorante_id") and config.get("password"):
        out.append(Destinazione("iammi", STATE_PATH, IammiClient(config["ristorante_id"], config["password"], config["base_url"])))
    return out


# ---------------------------------------------------------------------------
# Stato sincronizzazione
# ---------------------------------------------------------------------------

def _leggi_stato(percorso: Path = STATE_PATH) -> "date | None":
    """Restituisce l'ultima data sincronizzata con successo, o None se mai eseguito."""
    if percorso.exists():
        try:
            return date.fromisoformat(percorso.read_text().strip())
        except ValueError:
            pass
    return None


def _salva_stato(giorno: date, percorso: Path = STATE_PATH) -> None:
    """Salva la data dell'ultimo giorno sincronizzato con successo."""
    percorso.write_text(giorno.isoformat())


# ---------------------------------------------------------------------------
# Logica principale di scarico
# ---------------------------------------------------------------------------

def esegui_scarico(config: dict, giorno: date, dest: Destinazione) -> bool:
    """
    Legge le vendite di `giorno` dal database e le invia alla destinazione `dest`.

    Restituisce True se completato con successo (anche se non ci sono vendite),
    False in caso di errore di lettura o di invio.
    """
    if isinstance(dest.client, ZMenuClient):
        return esegui_scarico_zmenu(config, giorno, dest)

    domani = giorno + timedelta(days=1)

    logging.info("[%s] Scarico vendite del %s...", dest.nome, giorno.strftime("%Y-%m-%d"))

    try:
        transazioni = leggi_vendite(config, giorno, domani)
    except Exception:
        logging.error(
            "Errore durante la lettura del database:\n%s", traceback.format_exc().strip()
        )
        return False

    logging.info("Trovate %d transazioni.", len(transazioni))

    if not transazioni:
        logging.info("Nessuna vendita da inviare.")
        return True

    vendite = [transazione_a_json(t) for t in transazioni]

    try:
        dest.client.invia_vendite(vendite, batch_size=config.get("batch_size", 100))
    except Exception:
        logging.error(
            "[%s] Errore durante l'invio delle vendite:\n%s", dest.nome, traceback.format_exc().strip()
        )
        return False

    return True


def esegui_backfill(config: dict, dest: Destinazione) -> None:
    """I giorni mancanti fino a ieri, poi le ore gia' battute di OGGI (vedi `invia_oggi_parziale`)."""
    _backfill_giorni(config, dest)
    invia_oggi_parziale(config, dest)


def invia_oggi_parziale(config: dict, dest: Destinazione) -> None:
    """
    Gli scontrini dopo mezzanotte appartengono alla serata di IERI ma hanno la data di OGGI (es. 00:05 del 27 = cena del 26):
    mandando solo «ieri» alle 05:00 il server li avrebbe solo il giorno dopo. Qui si manda anche oggi, fino all'ora corrente.
    Non tocca lo stato: i giorni gia' inviati non si rimandano, e domani «oggi» tornera' intero come «ieri» (le righe hanno chiave, si aggiornano, niente doppioni).
    Un errore qui non ferma nulla: il giorno intero arriva comunque il giorno dopo.
    """
    if not isinstance(dest.client, ZMenuClient):
        return
    try:
        if esegui_scarico_zmenu(config, date.today(), dest):
            logging.info("[%s] Inviate anche le ore gia' battute di oggi (scontrini dopo mezzanotte).", dest.nome)
    except Exception:
        logging.warning("[%s] Invio parziale di oggi non riuscito (si recupera domani):\n%s", dest.nome, traceback.format_exc().strip())


def _backfill_giorni(config: dict, dest: Destinazione) -> None:
    """
    Scarica per `dest` tutti i giorni mancanti fino a ieri.

    Se non e' mai stato eseguito uno scarico, recupera gli ultimi `backfill_giorni`
    giorni (default 30). Se l'ultimo sync e' recente, scarica solo i giorni mancanti.
    Aggiorna lo stato della destinazione dopo ogni giorno inviato con successo.
    """
    if isinstance(dest.client, ZMenuClient) and not invia_struttura_e_anagrafica(config, dest):
        logging.warning("[zmenu] Struttura/anagrafiche non inviate: riprovo al prossimo giro.")
        return

    ieri = date.today() - timedelta(days=1)
    ultimo_sync = _leggi_stato(dest.stato)
    giorni_iniziali = config.get("zm_giorni", 30) if isinstance(dest.client, ZMenuClient) else config.get("backfill_giorni", 30)

    if ultimo_sync is None:
        primo_giorno = ieri - timedelta(days=giorni_iniziali - 1)
        logging.info(
            "[%s] Primo avvio: recupero dati dal %s al %s (%d giorni).",
            dest.nome,
            primo_giorno.strftime("%Y-%m-%d"),
            ieri.strftime("%Y-%m-%d"),
            giorni_iniziali,
        )
    else:
        primo_giorno = ultimo_sync + timedelta(days=1)
        if primo_giorno > ieri:
            logging.info("[%s] Dati gia' aggiornati (ultimo sync: %s).", dest.nome, ultimo_sync)
            return
        logging.info(
            "[%s] Recupero %d giorni mancanti (%s -> %s).",
            dest.nome,
            (ieri - ultimo_sync).days,
            primo_giorno.strftime("%Y-%m-%d"),
            ieri.strftime("%Y-%m-%d"),
        )

    giorno = primo_giorno
    while giorno <= ieri:
        if esegui_scarico(config, giorno, dest):
            _salva_stato(giorno, dest.stato)
        else:
            logging.warning("[%s] Scarico del %s fallito, backfill interrotto.", dest.nome, giorno.strftime("%Y-%m-%d"))
            return
        giorno += timedelta(days=1)


# ---------------------------------------------------------------------------
# Loop del servizio
# ---------------------------------------------------------------------------

def _secondi_al_prossimo(run_time: str) -> float:
    """Calcola i secondi mancanti al prossimo orario di scarico (formato HH:MM)."""
    ora, minuto = map(int, run_time.split(":"))
    now = datetime.now()
    prossima = now.replace(hour=ora, minute=minuto, second=0, microsecond=0)
    if prossima <= now:
        prossima += timedelta(days=1)
    return (prossima - now).total_seconds()


def avvia_servizio(stop_event=None) -> None:
    """
    Loop principale del servizio.

    All'avvio esegue il backfill dei giorni mancanti (fino a 30 per default),
    poi si mette in attesa fino all'orario configurato (default 05:00) e
    ripete ogni 24 ore scaricando il giorno precedente.

    Args:
        stop_event: Oggetto win32event (opzionale) per fermare il servizio da Windows.
    """
    try:
        config = carica_config()
    except FileNotFoundError as e:
        print(f"ERRORE: {e}", file=sys.stderr)
        sys.exit(1)

    setup_logging(config)
    logging.info("=== iammi ZMenu Plugin avviato ===")
    logging.info("Server DB: %s  Database: %s", config["db_server"], config["db_database"])
    dest = destinazioni(config)
    if not dest:
        logging.warning("Nessuna destinazione configurata (zmenu.ini oppure [iammi] in config.ini): i dati non partono.")
    for d in dest:
        logging.info("Destinazione attiva: %s", d.nome)
    logging.info("Orario scarico giornaliero: %s", config["run_time"])

    for d in dest:
        esegui_backfill(config, d)

    try:
        while True:
            attesa_totale = _secondi_al_prossimo(config["run_time"])
            prossima = datetime.now() + timedelta(seconds=attesa_totale)
            logging.info(
                "Prossimo scarico: %s (tra %.0f secondi / %.1f ore)",
                prossima.strftime("%Y-%m-%d %H:%M"),
                attesa_totale,
                attesa_totale / 3600,
            )

            trascorsi = 0.0
            while trascorsi < attesa_totale:
                chunk = min(60.0, attesa_totale - trascorsi)

                if stop_event is not None:
                    import win32event  # noqa: PLC0415

                    result = win32event.WaitForSingleObject(stop_event, int(chunk * 1000))
                    if result == win32event.WAIT_OBJECT_0:
                        logging.info("Servizio arrestato su richiesta.")
                        return
                else:
                    time.sleep(chunk)

                trascorsi += chunk

            try:
                config = carica_config()
            except Exception:
                logging.warning("Impossibile ricaricare config.ini, uso configurazione precedente.")

            # Si passa dal backfill, che riparte dall'ultimo giorno riuscito di CIASCUNA destinazione:
            # un giorno fallito ieri si rimanda oggi, senza buchi.
            for d in destinazioni(config):
                esegui_backfill(config, d)
            _storico_notturno(config, stop_event)

    except KeyboardInterrupt:
        logging.info("Servizio arrestato.")


# ---------------------------------------------------------------------------
# Wrapper servizio Windows (pywin32)
# ---------------------------------------------------------------------------

try:
    import servicemanager
    import win32event
    import win32service
    import win32serviceutil

    class IammiZMenuService(win32serviceutil.ServiceFramework):
        _svc_name_ = "IammiZMenu"
        _svc_display_name_ = "iammi ZMenu Plugin"
        _svc_description_ = (
            "Invia le vendite ZMenu all'endpoint iammi "
            "ogni giorno all'orario configurato in config.ini."
        )

        def __init__(self, args):
            win32serviceutil.ServiceFramework.__init__(self, args)
            self._stop_event = win32event.CreateEvent(None, 0, 0, None)

        def SvcStop(self):
            self.ReportServiceStatus(win32service.SERVICE_STOP_PENDING)
            win32event.SetEvent(self._stop_event)

        def SvcDoRun(self):
            servicemanager.LogMsg(
                servicemanager.EVENTLOG_INFORMATION_TYPE,
                servicemanager.PYS_SERVICE_STARTED,
                (self._svc_name_, ""),
            )
            avvia_servizio(stop_event=self._stop_event)

    _WIN32_AVAILABLE = True

except ImportError:
    _WIN32_AVAILABLE = False


# ---------------------------------------------------------------------------
# Comandi di utilità
# ---------------------------------------------------------------------------

def _cmd_test_db(config: dict) -> None:
    """Testa la connessione al database e stampa le transazioni trovate per ieri."""
    print(f"Server: {config['db_server']}")
    print(f"Database: {config['db_database']}")
    auth = f"Utente: {config['db_username']}" if config.get("db_username") else "Windows Authentication"
    print(f"Autenticazione: {auth}")
    ieri = date.today() - timedelta(days=1)
    oggi = date.today()
    transazioni = leggi_vendite(config, ieri, oggi)
    print(f"Trovate {len(transazioni)} transazioni per il {ieri.strftime('%Y-%m-%d')}")
    for t in transazioni[:5]:
        print(
            f"  idTransazione={t.id_transazione}  "
            f"Importo={t.importo_totale:.2f}  "
            f"Righe={len(t.righe)}"
        )
    if len(transazioni) > 5:
        print(f"  ... e altre {len(transazioni) - 5}")


def _cmd_test_api(config: dict) -> None:
    """Testa l'autenticazione con le destinazioni attive."""
    dest = destinazioni(config)
    if not dest:
        print("ERRORE: nessuna destinazione (zmenu.ini con url e chiave; oppure [iammi] in config.ini)")
        sys.exit(1)
    ko = False
    for d in dest:
        try:
            if isinstance(d.client, ZMenuClient):
                print(f"{d.nome}: OK (locale: {d.client.verifica()})")
            else:
                d.client._login()
                print(f"{d.nome}: OK")
        except Exception as exc:
            ko = True
            print(f"{d.nome}: ERRORE - {exc}")
    if ko:
        sys.exit(1)


def _cmd_zmenu_ora(config: dict) -> None:
    """Invia subito struttura, anagrafiche e ieri a OGNI destinazione MarginMaster (Vercel e server), poi mostra cosa ha ricevuto."""
    setup_logging(config)
    tutte = [d for d in destinazioni(config) if isinstance(d.client, ZMenuClient)]
    if not tutte:
        print("ERRORE: zmenu.ini mancante o senza url/chiave")
        sys.exit(1)
    ieri = date.today() - timedelta(days=1)
    ok_tutte = True
    for dest in tutte:
        print(f"\n--- {dest.nome}: {dest.client._base}")
        try:
            ok = invia_struttura_e_anagrafica(config, dest)
            ok = esegui_scarico_zmenu(config, ieri, dest) and ok
            ok = esegui_scarico_zmenu(config, date.today(), dest) and ok      # le ore gia' battute di oggi: gli scontrini dopo mezzanotte
            print("Cosa ha ricevuto:")
            for t in dest.client.riepilogo():
                print(f"  {t['tabella']:<24} {t['righe']:>7} righe in {t['lotti']} lotti ({t['primo']} .. {t['ultimo']})")
        except Exception as exc:
            ok = False
            print(f"ERRORE: {exc}")
        print(f"{dest.nome}: " + ("INVIO COMPLETATO" if ok else "INVIO CON ERRORI: vedi sopra / service.log"))
        ok_tutte = ok_tutte and ok
    if not ok_tutte:
        sys.exit(1)


def _primo_giorno_cassa(config: dict) -> "date | None":
    """Il giorno del primo scontrino presente nel database di ZMenu (None se non ce n'e')."""
    conn = _connetti(config)
    try:
        cur = conn.cursor()
        cur.execute("SELECT MIN(trans_date) FROM transactions")
        v = cur.fetchone()[0]
    finally:
        conn.close()
    if v is None:
        return None
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    t = str(v).strip()[:10].replace("/", "-")
    try:
        return date.fromisoformat(t) if "-" in t else datetime.strptime(str(v).strip()[:8], "%Y%m%d").date()
    except ValueError:
        return None


def _scarica_storico(config: dict, dest: "Destinazione", scadenza: "datetime | None" = None, stop_event=None) -> str:
    """Un giorno alla volta, dal primo scontrino a ieri, riprendendo da last_sync_storico.txt.
    Ritorna "completo", "scaduto" (e' finito il tempo della notte: si riprende domani), "fermato" (servizio fermato) o "errore"."""
    if not invia_struttura_e_anagrafica(config, dest):
        print("ERRORE: struttura e anagrafiche non inviate, riprova.")
        return "errore"
    primo = _primo_giorno_cassa(config)
    if primo is None:
        print("Nessuno scontrino nel database di ZMenu: niente da recuperare.")
        return "completo"
    ieri = date.today() - timedelta(days=1)
    fatto = _leggi_stato(STATE_STORICO_PATH)
    giorno = (fatto + timedelta(days=1)) if fatto else primo
    totale = max(1, (ieri - primo).days + 1)
    msg = f"Storico: dal {primo.isoformat()} a {ieri.isoformat()} ({totale} giorni)." + (f" Riprendo dal {giorno.isoformat()}." if fatto else "")
    print(msg)
    logging.info("[storico] %s", msg)
    n = 0
    while giorno <= ieri:
        if scadenza is not None and datetime.now() >= scadenza:
            logging.info("[storico] tempo della notte finito: fatti %d giorni, riprendo dal %s", n, giorno.isoformat())
            return "scaduto"
        if stop_event is not None:
            import win32event  # noqa: PLC0415
            if win32event.WaitForSingleObject(stop_event, 0) == win32event.WAIT_OBJECT_0:
                return "fermato"
        if not esegui_scarico_zmenu(config, giorno, dest):
            print(f"\nFERMO al {giorno.isoformat()}: errore (vedi sopra e service.log). Si riprende da qui.")
            logging.error("[storico] fermo al %s", giorno.isoformat())
            return "errore"
        _salva_stato(giorno, STATE_STORICO_PATH)
        n += 1
        if n % 10 == 0 or giorno == ieri:
            print(f"  {giorno.isoformat()}  ({(giorno - primo).days + 1}/{totale})")
            logging.info("[storico] %s (%d/%d)", giorno.isoformat(), (giorno - primo).days + 1, totale)
        giorno += timedelta(days=1)
    logging.info("[storico] COMPLETATO: tutti i giorni dal %s a %s", primo.isoformat(), ieri.isoformat())
    return "completo"


def _storico_notturno(config: dict, stop_event=None) -> None:
    """Chiamata dal servizio dopo lo scarico di ogni notte: se lo storico e' stato richiesto (STORICO.bat), ne recupera un pezzo (al massimo
    STORICO_ORE_NOTTE ore) e riprende la notte dopo, finche' non e' tutto. A fine lavoro toglie la richiesta."""
    if not STORICO_RICHIESTO_PATH.exists():
        return
    dest = next((d for d in destinazioni(config) if isinstance(d.client, ZMenuClient)), None)
    if dest is None:
        logging.warning("[storico] richiesto ma zmenu.ini manca o e' senza url/chiave")
        return
    try:
        esito = _scarica_storico(config, dest, scadenza=datetime.now() + timedelta(hours=STORICO_ORE_NOTTE), stop_event=stop_event)
    except Exception:
        logging.error("[storico] errore imprevisto:\n%s", traceback.format_exc().strip())
        return
    if esito == "completo":
        try:
            STORICO_RICHIESTO_PATH.unlink()
        except OSError:
            pass
        logging.info("[storico] richiesta chiusa: lo storico e' tutto su MarginMaster")


def _cmd_storico(config: dict) -> None:
    """STORICO.bat: NON scarica adesso. Segna che lo storico va recuperato e se ne occupa il servizio, di notte, dopo lo scarico di ieri
    (al massimo 3 ore a notte, poi riprende la notte dopo). Con `storico --ora` lo scarica subito, in questa finestra (a mano, per le prove)."""
    setup_logging(config)
    if "--ora" in sys.argv:
        dest = next((d for d in destinazioni(config) if isinstance(d.client, ZMenuClient)), None)
        if dest is None:
            print("ERRORE: zmenu.ini mancante o senza url/chiave")
            sys.exit(1)
        esito = _scarica_storico(config, dest)
        if esito != "completo":
            sys.exit(1)
        print("\nSTORICO COMPLETATO: tutti i giorni dal primo scontrino a ieri sono su MarginMaster.")
        return
    fatto = _leggi_stato(STATE_STORICO_PATH)
    STORICO_RICHIESTO_PATH.write_text(datetime.now().isoformat(timespec="seconds"))
    print("Lo storico e' PROGRAMMATO: lo recupera il servizio stanotte, dopo lo scarico di ieri (alle " + config["run_time"] + ").")
    print("Non devi tenere acceso niente tranne il servizio. Se una notte non basta, riprende la notte dopo da solo.")
    if fatto:
        print(f"Riprendera' dal {(fatto + timedelta(days=1)).isoformat()} (ultimo giorno gia' recuperato: {fatto.isoformat()}).")
    print("Il servizio e il PC devono restare accesi. Per vedere come va: il file service.log (righe [storico]).")


def _cmd_test_esclusi(config: dict) -> None:
    """Prova sul PC che le colonne «Non serve» non escono piu': legge gli ultimi giorni, applica il filtro vero e controlla."""
    setup_logging(config)
    ko = False
    for dietro in range(1, 8):
        giorno = date.today() - timedelta(days=dietro)
        dati = raccogli_giorno(config, giorno)
        if dati.get("transactions"):
            break
    else:
        print("Nessuno scontrino negli ultimi 7 giorni: niente da controllare.")
        return
    print(f"Giorno controllato: {giorno.isoformat()}")
    for tab, esclusi in ESCLUDI_COLONNE.items():
        if tab == "articles":
            righe = leggi_anagrafica(config, tab) or []
        else:
            righe = dati.get(tab, [])
        presenti = {c for r in righe for c in r["dati"]}
        rimaste = sorted(presenti & esclusi)
        print(f"  {tab:<16} {len(righe):>6} righe, {len(presenti):>3} colonne in uscita, escluse ancora presenti: {', '.join(rimaste) if rimaste else 'nessuna'}")
        ko = ko or bool(rimaste)
    print("CONTROLLO NON SUPERATO" if ko else "CONTROLLO SUPERATO: le colonne escluse non escono dal PC")
    if ko:
        sys.exit(1)


def _cmd_run_once(config: dict, dry_run: bool = False) -> None:
    """Esegue uno scarico delle vendite di ieri e poi esce."""
    setup_logging(config)
    ieri = date.today() - timedelta(days=1)
    if dry_run:
        logging.info("DRY RUN: i dati verranno mostrati ma non inviati.")
        oggi = date.today()
        transazioni = leggi_vendite(config, ieri, oggi)
        vendite = [transazione_a_json(t) for t in transazioni]
        print(json.dumps(vendite, ensure_ascii=False, indent=2))
    else:
        for d in destinazioni(config):
            if esegui_scarico(config, ieri, d):
                _salva_stato(ieri, d.stato)


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""

    if cmd == "run":
        avvia_servizio()
        sys.exit(0)

    if cmd in ("run-once", ""):
        try:
            config = carica_config()
        except FileNotFoundError as e:
            print(f"ERRORE: {e}")
            sys.exit(1)
        dry_run = "--dry-run" in sys.argv
        _cmd_run_once(config, dry_run=dry_run)
        sys.exit(0)

    if cmd == "test-db":
        try:
            config = carica_config()
        except FileNotFoundError as e:
            print(f"ERRORE: {e}")
            sys.exit(1)
        _cmd_test_db(config)
        sys.exit(0)

    if cmd == "zmenu-ora":
        try:
            config = carica_config()
        except FileNotFoundError as e:
            print(f"ERRORE: {e}")
            sys.exit(1)
        _cmd_zmenu_ora(config)
        sys.exit(0)

    if cmd == "storico":
        try:
            config = carica_config()
        except FileNotFoundError as e:
            print(f"ERRORE: {e}")
            sys.exit(1)
        _cmd_storico(config)
        sys.exit(0)

    if cmd == "test-esclusi":
        try:
            config = carica_config()
        except FileNotFoundError as e:
            print(f"ERRORE: {e}")
            sys.exit(1)
        _cmd_test_esclusi(config)
        sys.exit(0)

    if cmd == "test-api":
        try:
            config = carica_config()
        except FileNotFoundError as e:
            print(f"ERRORE: {e}")
            sys.exit(1)
        _cmd_test_api(config)
        sys.exit(0)

    if not _WIN32_AVAILABLE:
        print(
            "ERRORE: pywin32 non installato. "
            "Per gestire il servizio Windows esegui: pip install pywin32"
        )
        sys.exit(1)

    win32serviceutil.HandleCommandLine(IammiZMenuService)
