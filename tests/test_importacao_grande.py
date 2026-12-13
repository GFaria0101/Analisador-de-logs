"""Verifica a importação incremental com arquivos e bancos sintéticos."""

from contextlib import closing, redirect_stdout
import hashlib
import io
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import tracemalloc
import unittest

import analisador


CLI = Path(analisador.__file__).resolve()


class ImportacaoGrandeTest(unittest.TestCase):
    def setUp(self):
        temporario = tempfile.TemporaryDirectory()
        self.addCleanup(temporario.cleanup)
        self.pasta = Path(temporario.name)
        self.banco = self.pasta / "teste.sqlite3"
        self.log = self.pasta / "sintetico.log"

    def cli(self, *args):
        return subprocess.run(
            [sys.executable, "-X", "utf8", str(CLI), "--banco", str(self.banco), *args],
            text=True, encoding="utf-8", capture_output=True, timeout=15,
        )

    def test_importa_arquivo_grande_sem_alocar_o_arquivo_inteiro(self):
        linha = b"2026-12-13T10:00:00Z INFO " + b"x" * 2048 + b"\n"
        with self.log.open("wb") as arquivo:
            for _ in range(2400):
                arquivo.write(linha)
        with closing(sqlite3.connect(self.banco)) as banco:
            banco.executescript(analisador.ESQUEMA)
            tracemalloc.start()
            try:
                with redirect_stdout(io.StringIO()):
                    analisador.importar(banco, self.log, None)
                _, pico = tracemalloc.get_traced_memory()
            finally:
                tracemalloc.stop()
            self.assertEqual(banco.execute("SELECT COUNT(*) FROM eventos").fetchone(), (2400,))
        self.assertLess(pico, 3 * 1024 * 1024, f"Pico de alocação Python: {pico} bytes")

    def test_cli_preserva_hash_linhas_e_reimportacao_por_site(self):
        conteudo = (
            "\ufeff2026-12-13T10:00:00Z ERROR primeiro\r\n"
            "\r2026-12-13T10:00:01Z ERROR segundo\u2028"
            "2026-12-13T10:00:02Z ERROR terceiro"
        ).encode("utf-8")
        self.log.write_bytes(conteudo)
        for site in ("Portal", "Loja"):
            resultado = self.cli("importar", str(self.log), "--site", site)
            self.assertEqual(resultado.returncode, 0, resultado.stderr)
        self.assertIn("já foi importado", resultado.stdout)
        with closing(sqlite3.connect(self.banco)) as banco:
            self.assertEqual(
                banco.execute("SELECT sha256 FROM importacoes").fetchall(),
                [(hashlib.sha256(conteudo).hexdigest(),)],
            )
        resultado = self.cli("pesquisar", "--site", "Loja", "--formato", "jsonl")
        self.assertEqual(resultado.returncode, 0, resultado.stderr)
        eventos = [json.loads(linha) for linha in resultado.stdout.splitlines()]
        self.assertEqual(
            [(evento["linha"], evento["mensagem"]) for evento in eventos],
            [(4, "terceiro"), (3, "segundo"), (1, "primeiro")],
        )

    def test_cli_desfaz_importacao_se_utf8_invalido_no_fim(self):
        original = b"2026-12-13T10:00:00Z ERROR original\n"
        self.log.write_bytes(original)
        resultado = self.cli("importar", str(self.log), "--site", "Portal")
        self.assertEqual(resultado.returncode, 0, resultado.stderr)
        self.log.write_bytes(original * 40000 + b"\xff\n")
        resultado = self.cli("importar", str(self.log), "--site", "Loja")
        self.assertEqual(resultado.returncode, 1)
        self.assertIn("utf-8", resultado.stderr)
        self.assertNotIn("Traceback", resultado.stderr)
        with closing(sqlite3.connect(self.banco)) as banco:
            self.assertEqual(banco.execute("SELECT COUNT(*) FROM importacoes").fetchone(), (1,))
            self.assertEqual(banco.execute("SELECT COUNT(*) FROM eventos").fetchone(), (1,))
            self.assertEqual(banco.execute("SELECT site FROM sites").fetchall(), [("Portal",)])
