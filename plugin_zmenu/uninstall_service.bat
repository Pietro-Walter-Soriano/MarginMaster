@echo off
echo Rimozione servizio iammi ZMenu Plugin...
python main.py stop
python main.py remove
if %errorlevel% neq 0 (
    echo ERRORE durante la rimozione.
    pause
    exit /b %errorlevel%
)
echo Servizio rimosso con successo.
pause
