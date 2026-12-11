"""Verifica que consultar não cria nem inicializa um banco."""

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


CLI = Path(__file__).resolve().parents[1] / "analisador.py"


class BancoConsultaTest(unittest.TestCase):
    def setUp(self):
        temporario = tempfile.TemporaryDirectory()
        self.addCleanup(temporario.cleanup)
        self.pasta = Path(temporario.name)

    def cli(self, *args):
        return subprocess.run(
            [sys.executable, "-X", "utf8", str(CLI), *args],
            cwd=self.pasta, capture_output=True, text=True, encoding="utf-8", timeout=10,
        )

    def test_consultas_rejeitam_banco_ausente_sem_criar_arquivo(self):
        for prefixo, nome in (((), "logs.sqlite3"), (("--banco", "outro.sqlite3"), "outro.sqlite3")):
            for comando in (("pesquisar", "--formato", "jsonl"), ("resumo",)):
                with self.subTest(banco=nome, comando=comando):
                    resultado = self.cli(*prefixo, *comando)
                    self.assertFalse((self.pasta / nome).exists())
                    self.assertEqual(resultado.returncode, 1)
                    self.assertEqual(resultado.stdout, "")
                    for trecho in (nome, "não encontrado", "--banco", "importar"):
                        self.assertIn(trecho, resultado.stderr)

    def test_consultas_nao_inicializam_arquivo_vazio_existente(self):
        banco = self.pasta / "vazio.sqlite3"
        banco.touch()
        resultado = self.cli("--banco", banco.name, "pesquisar", "--formato", "jsonl")
        self.assertEqual(banco.read_bytes(), b"")
        self.assertEqual(resultado.returncode, 1)
        self.assertEqual(resultado.stdout, "")
        self.assertTrue(resultado.stderr)

    def test_importa_e_consulta_caminho_com_espaco_unicode_e_delimitadores(self):
        banco = self.pasta / "catálogo #100%.sqlite3"
        arquivo = self.pasta / "exemplo.log"
        arquivo.write_text("2026-12-11T09:00:00Z ERROR exemplo sintético\n", encoding="utf-8")
        opcoes = ("--banco", banco.name)
        importacao = self.cli(*opcoes, "importar", arquivo.name, "--site", "Portal")
        self.assertEqual(importacao.returncode, 0, importacao.stderr)
        original = banco.read_bytes()

        pesquisa = self.cli(*opcoes, "pesquisar", "--formato", "jsonl")
        self.assertEqual(pesquisa.returncode, 0, pesquisa.stderr)
        self.assertIn('"nivel": "ERROR"', pesquisa.stdout)
        resumo = self.cli(*opcoes, "resumo", "--site", "Portal")
        self.assertEqual(resumo.returncode, 0, resumo.stderr)
        self.assertIn("ERROR: 1", resumo.stdout)

        vazio = self.cli(*opcoes, "pesquisar", "--formato", "jsonl", "--site", "Outro")
        self.assertEqual((vazio.returncode, vazio.stdout, vazio.stderr), (0, "", ""))
        self.assertEqual(banco.read_bytes(), original)
