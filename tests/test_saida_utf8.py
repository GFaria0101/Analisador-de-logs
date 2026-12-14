"""Verifica a saída redirecionada com caracteres fora da página de código local."""

import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


CLI = Path(__file__).resolve().parents[1] / "analisador.py"
MENSAGEM = "Falha no pedido 日本 ✓ catálogo"


class SaidaUtf8Test(unittest.TestCase):
    def setUp(self):
        temporario = tempfile.TemporaryDirectory()
        self.addCleanup(temporario.cleanup)
        pasta = Path(temporario.name)
        self.banco = pasta / "teste.sqlite3"
        log = pasta / "portal.log"
        log.write_text(f"2026-12-01T10:00:00Z ERROR {MENSAGEM}\n", encoding="utf-8")
        # Simula um terminal sem UTF-8: sem modo UTF-8 nem PYTHONIOENCODING.
        self.ambiente = {
            chave: valor for chave, valor in os.environ.items()
            if chave not in ("PYTHONUTF8", "PYTHONIOENCODING")
        }
        self.ambiente["PYTHONIOENCODING"] = "cp1252"
        self.cli("importar", str(log))

    def cli(self, *args):
        resultado = subprocess.run(
            [sys.executable, str(CLI), "--banco", str(self.banco), *args],
            capture_output=True, env=self.ambiente, timeout=10,
        )
        self.assertEqual(resultado.returncode, 0, resultado.stderr.decode("utf-8", "replace"))
        return resultado.stdout.decode("utf-8")

    def test_pesquisa_redirecionada_preserva_caracteres(self):
        self.assertIn(MENSAGEM, self.cli("pesquisar"))

    def test_resumo_redirecionado_preserva_caracteres(self):
        saida = self.cli("resumo", "--nivel", "ERROR")
        self.assertIn(MENSAGEM, saida)
        self.assertIn("Linhas sem classificação estruturada: 0", saida)


if __name__ == "__main__":
    unittest.main()
