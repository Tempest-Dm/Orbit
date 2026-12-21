@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul || goto :node
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>24 || a===24 && b>=12 ? 0:1)" || goto :node
echo Iniciando Orbit. Para parar o servidor use Ctrl+C.
echo Os links de cadastro e de senha aparecem nesta janela.
node --env-file-if-exists=.env.local server/start.mjs --local --open
if errorlevel 1 goto :erro
exit /b 0
:node
echo Instale o Node.js 24 LTS atualizado em https://nodejs.org/ e abra este arquivo novamente.
pause
exit /b 1
:erro
echo Confira a mensagem acima e as instrucoes do README.md.
pause
exit /b 1
