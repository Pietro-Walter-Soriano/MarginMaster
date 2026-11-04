"""
iammi ZMenu Plugin
Servizio Windows che legge le vendite dal database SQL Server di ZMenu
e le invia, una volta al giorno all'orario configurato, a una o due destinazioni:
  - MarginMaster (POST /api/pos, chiave per locale)  -> sezione [marginmaster]
  - iammi (come prima)                               -> sezione [iammi]
Ogni destinazione ha il suo stato (ultimo giorno inviato): se una e' ferma, l'altra va avanti.

Uso:
    python main.py run             -- avvio in primo piano (test/debug)
    python main.py run-once        -- scarico singolo di ieri e uscita
    python main.py run-once --dry-run  -- mostra JSON senza inviare
    python main.py test-db         -- testa connessione al database
    python main.py test-api        -- testa le chiavi delle destinazioni attive
    python main.py install         -- installa come servizio Windows
    python main.py start           -- avvia il servizio Windows
    python main.py stop            -- ferma il servizio Windows
    python main.py remove          -- rimuove il servizio Windows
"""

from __future__ import annotations

import configparser
import json
import logging
import sys
import time
import traceback
import urllib.error
import urllib.request
from dataclasses import dataclass, field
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
STATE_MM_PATH = SCRIPT_DIR / "last_sync_marginmaster.txt"


def carica_config() -> dict:
    """Legge config.ini e restituisce un dizionario con tutte le impostazioni."""
    cfg = configparser.ConfigParser()
    if not CONFIG_PATH.exists():
        raise FileNotFoundError(f"File di configurazione non trovato: {CONFIG_PATH}")
    cfg.read(CONFIG_PATH, encoding="utf-8-sig")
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
        "mm_url": cfg.get("marginmaster", "url", fallback="").strip(),
        "mm_key": cfg.get("marginmaster", "chiave", fallback="").strip(),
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
# Client MarginMaster e destinazioni
# ---------------------------------------------------------------------------

class MarginMasterClient:
    """Client per POST /api/pos di MarginMaster. Niente login: una chiave per locale, sempre nell'intestazione."""

    def __init__(self, url: str, chiave: str) -> None:
        self._base = url.rstrip("/")
        self._chiave = chiave

    def _request(self, method: str, body=None) -> dict:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(f"{self._base}/api/pos", data=data, method=method)
        req.add_header("Authorization", f"Bearer {self._chiave}")
        if data is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"HTTP {e.code} su /api/pos: {err_body}") from e

    def verifica(self) -> str:
        """Prova la chiave: restituisce il locale a cui la chiave da' accesso."""
        return self._request("GET").get("locale", "?")

    def invia_vendite(self, vendite: list[dict], batch_size: int = 100) -> None:
        """Invia le vendite a lotti. Un lotto rifiutato ferma tutto: lo stato non avanza e il giorno si rimanda."""
        totale = len(vendite)
        batch_size = max(1, min(batch_size, 500))   # il server accetta al massimo 500 vendite per volta
        num_lotti = (totale + batch_size - 1) // batch_size
        for i in range(0, totale, batch_size):
            lotto = vendite[i : i + batch_size]
            logging.info("marginmaster: invio lotto %d/%d (%d vendite)...", i // batch_size + 1, num_lotti, len(lotto))
            self._request("POST", lotto)
        logging.info("marginmaster: %d vendite inviate con successo (%d lotti).", totale, num_lotti)


# ---------------------------------------------------------------------------
# Destinazioni: dove vanno le vendite. Ognuna ha il suo stato (ultimo giorno inviato),
# cosi' una destinazione ferma non blocca l'altra e non fa perdere giorni a nessuna.
# ---------------------------------------------------------------------------

@dataclass
class Destinazione:
    nome: str
    stato: Path
    client: object


def destinazioni(config: dict) -> list[Destinazione]:
    """Le destinazioni attive in base a config.ini: [marginmaster] e/o [iammi]."""
    out: list[Destinazione] = []
    if config.get("mm_url") and config.get("mm_key"):
        out.append(Destinazione("marginmaster", STATE_MM_PATH, MarginMasterClient(config["mm_url"], config["mm_key"])))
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
    """
    Scarica per `dest` tutti i giorni mancanti fino a ieri.

    Se non e' mai stato eseguito uno scarico, recupera gli ultimi `backfill_giorni`
    giorni (default 30). Se l'ultimo sync e' recente, scarica solo i giorni mancanti.
    Aggiorna lo stato della destinazione dopo ogni giorno inviato con successo.
    """
    ieri = date.today() - timedelta(days=1)
    ultimo_sync = _leggi_stato(dest.stato)

    if ultimo_sync is None:
        primo_giorno = ieri - timedelta(days=config.get("backfill_giorni", 30) - 1)
        logging.info(
            "[%s] Primo avvio: recupero dati dal %s al %s (%d giorni).",
            dest.nome,
            primo_giorno.strftime("%Y-%m-%d"),
            ieri.strftime("%Y-%m-%d"),
            config.get("backfill_giorni", 30),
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
        logging.warning("Nessuna destinazione configurata ([marginmaster] o [iammi] in config.ini): le vendite non partono.")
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
        print("ERRORE: nessuna destinazione in config.ini (sezione [marginmaster]: url e chiave; oppure [iammi])")
        sys.exit(1)
    ko = False
    for d in dest:
        try:
            if isinstance(d.client, MarginMasterClient):
                print(f"{d.nome}: OK (locale: {d.client.verifica()})")
            else:
                d.client._login()
                print(f"{d.nome}: OK")
        except Exception as exc:
            ko = True
            print(f"{d.nome}: ERRORE - {exc}")
    if ko:
        sys.exit(1)


def _cmd_run_once(config: dict, dry_run: bool = False) -> None:
    """Esegue uno scarico delle vendite di ieri e poi esce."""
    setup_logging(config)
    ieri = date.today() - timedelta(days=1)
    if dry_run:
        logging.info("DRY RUN: le vendite verranno mostrate ma non inviate.")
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
