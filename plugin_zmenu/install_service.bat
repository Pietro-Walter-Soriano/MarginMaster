@echo off
echo Installazione servizio iammi ZMenu Plugin...
python main.py install
if %errorlevel% neq 0 (
    echo ERRORE durante l'installazione.
    pause
    exit /b %errorlevel%
)
python main.py start
if %errorlevel% neq 0 (
    echo ERRORE durante l'avvio del servizio.
    pause
    exit /b %errorlevel%
)
echo Servizio installato e avviato con successo.
pause
