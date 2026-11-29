@echo off
rem Prototipo collegato a ERPNext: "portiere" su http://localhost:8081 (ERPNext deve essere acceso su http://localhost:8080)
rem Il progetto deve stare in Ubuntu (WSL) nella cartella ~/gestionale-magazzino. Online e su 8080 il prototipo resta su Supabase.
title Prototipo con ERPNext - NON chiudere questa finestra
echo Avvio del prototipo collegato a ERPNext...
echo Tra qualche secondo si apre il browser su http://localhost:8081
echo Per spegnerlo chiudi questa finestra.
start "" cmd /c "timeout /t 4 /nobreak >nul & start http://localhost:8081"
wsl.exe -d Ubuntu --cd ~/gestionale-magazzino -e python3 strumenti/erpnext/server-erpnext.py
echo.
echo Il prototipo si e fermato. Se vedi un errore qui sopra, fai una foto e mandala.
pause
