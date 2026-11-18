@echo off
rem PROGRAMMA il recupero di TUTTO lo storico di ZMenu (dal primo scontrino a ieri). NON scarica adesso: se ne occupa il servizio, di notte,
rem dopo lo scarico di ieri (al massimo 3 ore a notte; se non basta riprende la notte dopo da solo, da dove si era fermato).
rem Si lancia con doppio clic, dopo AGGIORNA.bat. Il servizio e il PC devono restare accesi di notte.
rem Per scaricare subito in questa finestra (solo per prova): python main.py storico --ora
cd /d "%~dp0"

echo.
python main.py storico

echo.
echo Fatto. Manda il testo di questa finestra a Claude (o fai una foto).
pause
