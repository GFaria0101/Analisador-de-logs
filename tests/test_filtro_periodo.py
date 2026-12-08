"""Integration tests for the CLI, using synthetic logs and a temporary SQLite DB."""

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


CLI = Path(__file__).resolve().parents[1] / "analisador.py"
LOGS = """2026-12-05T13:59:59Z [ERROR] antes do intervalo
2026-12-05T15:00:00+01:00 [ERROR] início do intervalo
2026-12-05T14:00:00.500000Z [WARNING] aviso no intervalo
2026-12-05T14:00:00.900000Z [ERROR] dentro do intervalo
2026-12-05T14:00:01Z [ERROR] fim do intervalo
2026-12-05T14:00:02Z [ERROR] depois do intervalo
erro sem data reconhecida
"""


class FiltroPeriodoTest(unittest.TestCase):
    def setUp(self):
        temporario = tempfile.TemporaryDirectory()
        self.addCleanup(temporario.cleanup)
        pasta = Path(temporario.name)
        self.banco = pasta / "teste.sqlite3"
        self.arquivo = pasta / "sintetico.log"
        self.arquivo.write_text(LOGS, encoding="utf-8")
        self.cli("importar", str(self.arquivo), "--site", "Portal", check=True)

    def cli(self, *args, check=False):
        return subprocess.run(
            [sys.executable, "-X", "utf8", str(CLI), "--banco", str(self.banco), *args],
            text=True, encoding="utf-8", capture_output=True, check=check,
        )

    def test_janela_inclui_inicio_e_exclui_fim(self):
        saida = self.cli(
            "pesquisar", "--site", "Portal", "--todos", "--desde", "2026-12-05T14:00:00Z",
            "--ate", "2026-12-05T15:00:01+01:00", check=True,
        ).stdout
        for trecho in ("início do intervalo", "aviso no intervalo", "dentro do intervalo"):
            self.assertIn(trecho, saida)
        for trecho in ("antes do intervalo", "fim do intervalo", "depois do intervalo", "erro sem data"):
            self.assertNotIn(trecho, saida)

    def test_limite_superior_sozinho_exclui_eventos_sem_data(self):
        saida = self.cli(
            "pesquisar", "--ate", "2026-12-05T14:00:01", check=True,
        ).stdout
        self.assertIn("antes do intervalo", saida)
        self.assertIn("dentro do intervalo", saida)
        self.assertNotIn("aviso no intervalo", saida)
        self.assertNotIn("fim do intervalo", saida)
        self.assertNotIn("erro sem data", saida)

    def test_limite_inferior_em_data_completa_funciona_com_texto(self):
        saida = self.cli(
            "pesquisar", "--desde", "2026-12-05", "--texto", "DEPOIS", check=True,
        ).stdout
        self.assertIn("depois do intervalo", saida)
        self.assertNotIn("antes do intervalo", saida)

    def test_sem_filtro_preserva_eventos_sem_data(self):
        saida = self.cli("pesquisar", check=True).stdout
        self.assertIn("erro sem data reconhecida", saida)
        self.assertIn("fim do intervalo", saida)

    def test_rejeita_data_invalida_e_intervalo_vazio_ou_invertido(self):
        invalida = self.cli("pesquisar", "--desde", "2026-02-30")
        self.assertEqual(invalida.returncode, 2)
        self.assertIn("ISO 8601", invalida.stderr)

        for inicio, fim in (
            ("2026-12-06", "2026-12-05"),
            ("2026-12-05T09:00:00Z", "2026-12-05T10:00:00+01:00"),
        ):
            with self.subTest(inicio=inicio, fim=fim):
                intervalo = self.cli("pesquisar", "--desde", inicio, "--ate", fim)
                self.assertEqual(intervalo.returncode, 2)
                self.assertIn("--desde deve ser anterior a --ate", intervalo.stderr)

    def test_fracoes_de_ate_nove_digitos_em_utc_e_com_fuso(self):
        arquivo = self.arquivo.with_name("fracoes.log")
        arquivo.write_text(
            "2026-12-05T14:12:00.123456789Z ERROR nove dígitos em UTC\n"
            "2026-12-05T15:12:00.7+01:00 WARN um dígito com fuso\n"
            "2026-12-05T11:12:00.654321987-03:00 ERROR nove dígitos com fuso\n"
            "2026-12-05T14:12:00.900000Z ERROR controle de seis dígitos\n"
            "2026-12-05T14:12:00.1234567890Z ERROR dez dígitos inválidos\n",
            encoding="utf-8",
        )
        self.cli("importar", str(arquivo), check=True)
        saida = self.cli(
            "pesquisar", "--todos", "--desde", "2026-12-05T14:12:00.123456000Z",
            "--ate", "2026-12-05T14:12:01Z", check=True,
        ).stdout
        for data, nivel, mensagem in (
            ("123456", "ERROR", "nove dígitos em UTC"),
            ("700000", "WARNING", "um dígito com fuso"),
            ("654321", "ERROR", "nove dígitos com fuso"),
            ("900000", "ERROR", "controle de seis dígitos"),
        ):
            with self.subTest(mensagem=mensagem):
                self.assertTrue(any(
                    linha.startswith(f"2026-12-05T14:12:00.{data}+00:00 {nivel} ")
                    and linha.endswith(mensagem)
                    for linha in saida.splitlines()
                ), saida)
        self.assertNotIn("dez dígitos inválidos", saida)

    def test_nivel_exato_combina_com_site_texto_e_periodo(self):
        arquivo = self.arquivo.with_name("outro.log")
        arquivo.write_text(
            "2026-12-05T14:00:00.600000Z WARN aviso em outro site\n"
            "2026-12-05T14:00:00.600000Z CRITICAL aviso crítico\n",
            encoding="utf-8",
        )
        self.cli("importar", str(arquivo), "--site", "Outro", check=True)
        args = (
            "pesquisar", "--nivel", "warning", "--texto", "AVISO",
            "--desde", "2026-12-05T14:00:00Z", "--ate", "2026-12-05T14:00:01Z",
        )
        saida = self.cli(*args, check=True).stdout
        self.assertIn("aviso no intervalo", saida)
        self.assertIn("aviso em outro site", saida)
        self.assertNotIn("aviso crítico", saida)
        portal = self.cli(*args, "--site", "Portal", check=True).stdout
        self.assertIn("aviso no intervalo", portal)
        self.assertNotIn("aviso em outro site", portal)

    def test_pesquisa_rejeita_nivel_invalido_e_conflito_com_todos(self):
        for opcoes, trecho in (
            (("--nivel", "inexistente"), "INEXISTENTE"),
            (("--todos", "--nivel", "INFO"), "--todos"),
        ):
            with self.subTest(opcoes=opcoes):
                resultado = self.cli("pesquisar", *opcoes)
                self.assertEqual(resultado.returncode, 2)
                self.assertIn(trecho, resultado.stderr.splitlines()[-1])
