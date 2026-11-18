@echo off
rem Recupera TUTTO lo storico di ZMenu (dal primo scontrino a ieri) e lo manda a MarginMaster.
rem Si lancia con doppio clic. Puo' durare a lungo: si puo' chiudere e rilanciare, riparte dall'ultimo giorno riuscito.
rem Non tocca l'invio di ogni giorno ne' config.ini / zmenu.ini.
cd /d "%~dp0"

echo.
echo == recupero dello storico (non chiudere la finestra finche' non dice COMPLETATO)
python main.py storico

echo.
echo Fatto. Manda il testo di questa finestra a Claude (o fai una foto).
pause
