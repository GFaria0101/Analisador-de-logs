"""Verifica a identificação da versão pela interface de linha de comando."""

import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


RAIZ = Path(__file__).resolve().parents[1]


class VersaoTest(unittest.TestCase):
    def test_cli_mostra_mesma_versao_da_extensao_sem_criar_banco(self):
        manifesto = RAIZ / "extensao" / "manifest.json"
        versao = json.loads(manifesto.read_text(encoding="utf-8"))["version"]
        self.assertRegex(versao, r"^[0-9]+\.[0-9]+\.[0-9]+$")

        with tempfile.TemporaryDirectory() as diretorio:
            copia = Path(diretorio) / "analisador.py"
            shutil.copyfile(RAIZ / "analisador.py", copia)
            resultado = subprocess.run(
                [sys.executable, copia.name, "--version"],
                cwd=diretorio, capture_output=True, text=True, timeout=10,
            )

            self.assertEqual(resultado.returncode, 0, resultado.stderr)
            self.assertEqual(resultado.stdout.strip(), versao)
            self.assertEqual(resultado.stderr, "")
            self.assertFalse((Path(diretorio) / "logs.sqlite3").exists())
