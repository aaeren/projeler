@echo off
rem Paneli paketler ve VS Code'a kurar.
cd /d "%~dp0"
call npx --yes @vscode/vsce package --allow-missing-repository --skip-license --no-dependencies --no-rewrite-relative-links --out "%TEMP%\projeler.vsix" || exit /b 1
call code --install-extension "%TEMP%\projeler.vsix" --force
