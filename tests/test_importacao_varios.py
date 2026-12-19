"""Verifica a importação de vários arquivos e de padrões com curinga."""

from contextlib import closing
import gzip
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest


CLI = Path(__file__).resolve().parents[1] / "analisador.py"


class ImportacaoVariosTest(unittest.TestCase):
    def setUp(self):
        temporario = tempfile.TemporaryDirectory()
        self.addCleanup(temporario.cleanup)
        self.pasta = Path(temporario.name)
        self.banco = self.pasta / "teste.sqlite3"
        (self.pasta / "portal.log").write_text(
            "2026-12-18T10:00:00Z ERROR atual\n", encoding="utf-8",
        )
        (self.pasta / "portal.log.1").write_text(
            "2026-12-17T10:00:00Z WARN ontem\n", encoding="utf-8",
        )
        with gzip.open(self.pasta / "portal.log.2.gz", "wt", encoding="utf-8") as arquivo:
            arquivo.write("2026-12-16T10:00:00Z ERROR anteontem\n")
        (self.pasta / "outro.log").write_text(
            "2026-12-18T10:00:00Z ERROR outro site\n", encoding="utf-8",
        )

    def cli(self, *args):
        return subprocess.run(
            [sys.executable, "-X", "utf8", str(CLI), "--banco", str(self.banco), *args],
            text=True, encoding="utf-8", capture_output=True, timeout=10,
        )

    def contagem(self):
        with closing(sqlite3.connect(self.banco)) as banco:
            return dict(banco.execute(
                "SELECT s.site, COUNT(*) FROM eventos e "
                "JOIN sites s ON s.importacao_id = e.importacao_id GROUP BY s.site"
            ))

    def test_curinga_importa_arquivos_rotacionados_e_gzip(self):
        resultado = self.cli("importar", str(self.pasta / "portal.log*"), "--site", "Portal")
        self.assertEqual(resultado.returncode, 0, resultado.stderr)
        self.assertEqual(resultado.stdout.count("Eventos importados: 1"), 3)
        self.assertEqual(self.contagem(), {"Portal": 3})

        pesquisa = self.cli("pesquisar", "--site", "Portal", "--todos")
        for mensagem in ("atual", "ontem", "anteontem"):
            self.assertIn(mensagem, pesquisa.stdout)
        self.assertNotIn("outro site", pesquisa.stdout)

    def test_varios_arquivos_ignora_repeticao_e_reimportacao(self):
        log = self.pasta / "portal.log"
        resultado = self.cli("importar", str(log), str(log), str(self.pasta / "portal.log.1"))
        self.assertEqual(resultado.returncode, 0, resultado.stderr)
        self.assertEqual(resultado.stdout.count("Eventos importados"), 2)

        de_novo = self.cli("importar", str(self.pasta / "portal.log*"))
        self.assertEqual(de_novo.returncode, 0, de_novo.stderr)
        self.assertEqual(de_novo.stdout.count("já foi importado"), 2)
        self.assertEqual(de_novo.stdout.count("Eventos importados: 1"), 1)

    def test_arquivo_com_erro_nao_impede_os_demais(self):
        quebrado = self.pasta / "quebrado.log.gz"
        quebrado.write_bytes(b"isto nao e gzip")
        resultado = self.cli(
            "importar", str(quebrado), str(self.pasta / "outro.log"), "--site", "Outro",
        )
        self.assertEqual(resultado.returncode, 1)
        self.assertIn("gzip inválido", resultado.stderr)
        self.assertIn("Arquivos com erro: 1 de 2", resultado.stderr)
        self.assertEqual(self.contagem(), {"Outro": 1})

    def test_curinga_sem_correspondencia_falha_sem_importar(self):
        resultado = self.cli("importar", str(self.pasta / "nada*.log"), str(self.pasta / "outro.log"))
        self.assertEqual(resultado.returncode, 1)
        self.assertIn("Nenhum arquivo corresponde", resultado.stderr)
        with closing(sqlite3.connect(self.banco)) as banco:
            total, = banco.execute("SELECT COUNT(*) FROM eventos").fetchone()
        self.assertEqual(total, 0)


if __name__ == "__main__":
    unittest.main()
