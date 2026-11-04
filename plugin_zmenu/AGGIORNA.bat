@echo off
rem Si lancia con doppio clic DOPO aver copiato tutta la cartella sul PC (come Amministratore se il servizio e' gia' installato).
rem config.ini del PC non viene toccato: qui dentro non c'e'.
cd /d "%~dp0"

echo.
echo == 1/4 dipendenze
python -m pip install -q -r requirements.txt

echo.
echo == 2/4 il database di ZMenu risponde?
python main.py test-db

echo.
echo == 3/4 la chiave di MarginMaster e' valida?
python main.py test-api

echo.
echo == 4/4 invio di prova: struttura di ZMenu, anagrafiche e ieri
python main.py zmenu-ora

echo.
echo == riavvio del servizio (se e' installato)
python main.py stop
python main.py start

echo.
echo Fatto. Manda il testo di questa finestra a Claude (o fai una foto).
pause
