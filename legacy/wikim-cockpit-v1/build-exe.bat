@echo off
chcp 65001 >nul
title WikiM Cockpit - Compilation EXE Portable
color 0B
cd /d "%~dp0"

echo ============================================================
echo   WIKIM COCKPIT - GENERATEUR D'EXECUTABLE PORTABLE (.EXE)
echo ============================================================
echo.

:: 1. Verification de Node.js / NPM
where npm >nul 2>nul
if %ERRORLEVEL% neq 0 (
    color 0C
    echo [ERREUR] Node.js / npm n'est pas installe ou n'est pas dans le PATH.
    pause
    exit /b 1
)

:: 2. Verification / Installation des dependances (electron + electron-builder)
if not exist "node_modules\electron-builder\" (
    echo [1/3] Installation d'Electron et Electron-Builder...
    call npm install
    if %ERRORLEVEL% neq 0 (
        color 0C
        echo [ERREUR] Echec lors de 'npm install'.
        pause
        exit /b 1
    )
) else (
    echo [1/3] Dependances deja presentes.
)

:: 3. Nettoyage de l'ancien dossier dist
if exist "dist\" (
    echo [2/3] Nettoyage de l'ancien dossier dist\...
    rmdir /s /q "dist"
) else (
    echo [2/3] Preparation du dossier de sortie dist\...
)

:: 4. Compilation de l'executable Windows Portable
echo [3/3] Empaquetage du code (app/ + src/) en .EXE Portable...
echo       (Cela peut prendre 30 a 60 secondes lors du premier build)
echo.

call npm run build:portable

if %ERRORLEVEL% neq 0 (
    color 0C
    echo.
    echo [ERREUR] La compilation a echoue. Verifiez les erreurs ci-dessus.
    pause
    exit /b 1
)

color 0A
echo.
echo ============================================================
echo   COMPILATION TERMINEE AVEC SUCCES !
echo   Fichier pret : dist\WikiM_Cockpit_v1.0.0_Portable.exe
echo ============================================================
echo.

:: Ouvre automatiquement le dossier dist dans l'explorateur Windows
explorer "%~dp0dist"
pause