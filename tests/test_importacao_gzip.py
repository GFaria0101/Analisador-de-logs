"""Verifica a leitura de logs compactados pela interface de linha de comando."""

import gzip
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


CLI = Path(__file__).resolve().parents[1] / "analisador.py"


class ImportacaoGzipTest(unittest.TestCase):
    def setUp(self):
        pasta = tempfile.TemporaryDirectory()
        self.addCleanup(pasta.cleanup)
        self.banco = Path(pasta.name) / "teste.sqlite3"
        self.log = self.banco.with_name("portal.log.1.GZ")

    def cli(self, *args):
        return subprocess.run(
            [sys.executable, "-X", "utf8", str(CLI), "--banco", str(self.banco), *args],
            text=True, encoding="utf-8", capture_output=True, timeout=15,
        )

    def test_importa_gzip_e_preserva_origem_numero_e_duplicatas(self):
        self.log.write_bytes(gzip.compress(
            "\ufeff2026-12-14T10:00:00Z INFO início\r\n\r\n"
            "2026-12-14T10:01:00Z ERROR falha sintética\n".encode("utf-8"),
            mtime=0,
        ))
        for site in ("Portal", "Loja"):
            resultado = self.cli("importar", str(self.log), "--site", site)
            self.assertEqual(resultado.returncode, 0, resultado.stderr)
        self.assertIn("já foi importado", resultado.stdout)
        resultado = self.cli("pesquisar", "--site", "Loja", "--nivel", "ERROR",
                             "--desde", "2026-12-14T10:01:00Z", "--formato", "jsonl")
        self.assertEqual(resultado.returncode, 0, resultado.stderr)
        eventos = [json.loads(linha) for linha in resultado.stdout.splitlines()]
        self.assertEqual(len(eventos), 1)
        self.assertEqual(eventos[0]["origem"], str(self.log.resolve()))
        self.assertEqual(eventos[0]["linha"], 3)
        self.assertEqual(eventos[0]["mensagem"], "falha sintética")

    def test_gzip_invalido_nao_deixa_eventos_parciais(self):
        evento = b"2026-12-14T10:01:00Z ERROR falha sintetica\n"
        valido = gzip.compress(evento * 1500, mtime=0)
        for defeito in (b"", b"nao compactado\n", valido[:-4]):
            with self.subTest(tamanho=len(defeito)):
                self.log.write_bytes(defeito)
                resultado = self.cli("importar", str(self.log), "--site", "Portal")
                self.assertEqual(resultado.returncode, 1, resultado.stdout)
                self.assertIn("gzip inválido", resultado.stderr)
                self.assertNotIn("Traceback", resultado.stderr)
                consulta = self.cli("pesquisar", "--todos", "--formato", "jsonl")
                self.assertEqual((consulta.returncode, consulta.stdout), (0, ""))
        self.log.write_bytes(gzip.compress(evento, mtime=0))
        resultado = self.cli("importar", str(self.log), "--site", "Portal")
        self.assertEqual(resultado.returncode, 0, resultado.stderr)
        self.assertIn("Eventos importados: 1", resultado.stdout)
