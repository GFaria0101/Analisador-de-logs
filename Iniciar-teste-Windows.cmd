@echo off
cd /d "%~dp0"
py -3 -V >nul 2>&1
if not errorlevel 1 (
    py -3 exemplos\testar_extensao.py --abrir
    goto fim
)
python -V >nul 2>&1
if not errorlevel 1 (
    python exemplos\testar_extensao.py --abrir
    goto fim
)
echo Python 3 nao encontrado. Instale o Python 3 para executar o teste local.
:fim
pause
