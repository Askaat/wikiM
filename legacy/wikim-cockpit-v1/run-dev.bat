@echo off
chcp 65001 >nul
title WikiM Cockpit - Mode Direct (Dev)
cd /d "%~dp0"

if not exist "node_modules\" (
    echo [WikiM] Premiere execution : installation d'Electron en cours...
    call npm install
)

echo [WikiM] Lancement direct du Cockpit...
call npm start