"""Verifica o resumo por site com arquivos sintéticos e SQLite temporário."""

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


CLI = Path(__file__).resolve().parents[1] / "analisador.py"


class ResumoSiteTest(unittest.TestCase):
    def setUp(self):
        pasta = tempfile.TemporaryDirectory()
        self.addCleanup(pasta.cleanup)
        self.pasta = Path(pasta.name)
        self.arquivo("portal", "2026-12-09T08:00:00Z ERROR erro do Portal\nlinha sem estrutura\n", "Portal")
        self.arquivo("api", "2026-12-09T08:01:00Z ERROR erro da API\n", "API")
        self.arquivo("api", "2026-12-09T08:01:00Z ERROR erro da API\n", "Outra API")
        self.arquivo("sem-site", "2026-12-09T08:02:00Z ERROR erro sem site\n")

    def arquivo(self, nome, dados, site=None):
        caminho = self.pasta / f"{nome}.log"
        caminho.write_text(dados, encoding="utf-8")
        opcoes = ("--site", site) if site else ()
        self.cli("importar", str(caminho), *opcoes)

    def cli(self, *args):
        return subprocess.run(
            [sys.executable, "-X", "utf8", str(CLI), "--banco", str(self.pasta / "logs.sqlite3"), *args],
            capture_output=True, encoding="utf-8", check=True, timeout=10,
        ).stdout

    def test_isola_contagens_invalidas_e_eventos_recentes(self):
        portal = self.cli("resumo", "--site", "Portal", "--nivel", "ERROR")
        self.assertIn("ERROR: 1", portal.splitlines())
        self.assertIn("Linhas sem classificação estruturada: 1", portal)
        self.assertIn("erro do Portal", portal)
        self.assertNotIn("erro da API", portal)
        self.assertNotIn("erro sem site", portal)

        for site in ("API", "Outra API"):
            with self.subTest(site=site):
                api = self.cli("resumo", "--site", site, "--nivel", "ERROR")
                self.assertIn("ERROR: 1", api.splitlines())
                self.assertIn("Linhas sem classificação estruturada: 0", api)
                self.assertIn("erro da API", api)
                self.assertNotIn("erro do Portal", api)

    def test_sem_site_preserva_resumo_global_e_site_ausente_retorna_zero(self):
        global_ = self.cli("resumo", "--nivel", "ERROR")
        self.assertIn("ERROR: 3", global_.splitlines())
        self.assertEqual(global_.count("erro da API"), 1)
        self.assertIn("erro sem site", global_)
        self.assertEqual(
            self.cli("resumo", "--site", "Inexistente").splitlines(),
            ["Linhas sem classificação estruturada: 0"],
        )
