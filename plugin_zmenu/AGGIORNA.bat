@echo off
rem Doppio clic. Chiede da solo i permessi di Amministratore.
rem Aggiorna il plugin, controlla tutto, manda ieri e le ore gia' battute di oggi a Vercel e al server, installa/riavvia il servizio (parte da solo con Windows).
rem config.ini del PC non viene toccato: qui dentro non c'e'.
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
cd /d "%~dp0"

echo.
echo == 1/6 dipendenze
python -m pip install -q -r requirements.txt

echo.
echo == 2/6 il database di ZMenu risponde?
python main.py test-db

echo.
echo == 3/6 le chiavi valgono? (devono uscire due OK: zmenu = Vercel, server = server nuovo)
python main.py test-api

echo.
echo == 4/6 le colonne «Non serve» non devono piu' uscire dal PC
python main.py test-esclusi

echo.
echo == 5/6 invio di prova di ieri e di oggi (scontrini dopo mezzanotte), a tutte e due le destinazioni
python main.py zmenu-ora

echo.
echo == 6/6 servizio: installato, avvio automatico con Windows, riavviato
python main.py stop >nul 2>&1
python main.py --startup auto install >nul 2>&1
python main.py --startup auto update
python main.py start
sc query IammiZMenu | find "STATE"

echo.
echo Fatto. Manda una foto di questa finestra (o il testo) a Walter / al Pi.
pause
