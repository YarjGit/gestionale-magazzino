@echo off
rem Verifica completa del gestionale sul Supabase LOCALE su Docker (mai il database vero: le prove si fermano da sole
rem se l'indirizzo non e' 127.0.0.1 / localhost). Prima: Docker acceso con il progetto "gestionale-magazzino" avviato.
chcp 65001 >nul
cd /d "%~dp0"
if not exist node_modules call npm install
echo.
echo === 1/2  Prove del database (tutte, compresa la verifica completa) sul Supabase locale ===
set DB=locale
call npx vitest run
echo.
echo === 2/2  Pagine vere del prototipo nel browser (Playwright, http://localhost:8090) ===
call npx playwright test
echo.
echo Finito. Alla fine il Supabase locale torna con i soli dati finti.
pause
