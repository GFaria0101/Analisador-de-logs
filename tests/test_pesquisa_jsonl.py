"""Verifica a saída JSON Lines pela interface de linha de comando."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


CLI = Path(__file__).resolve().parents[1] / "analisador.py"


class PesquisaJsonlTest(unittest.TestCase):
    def setUp(self):
        temporario = tempfile.TemporaryDirectory()
        self.addCleanup(temporario.cleanup)
        pasta = Path(temporario.name)
        self.banco = pasta / "teste.sqlite3"
        self.origem = pasta / "portal.log"
        self.origem.write_text(
            '2026-12-10T10:00:00+01:00 ERROR catálogo\t"dentro"\n'
            '2026-12-10T10:00:01+01:00 ERROR catálogo no limite\n'
            '2026-12-10T10:00:00+01:00 INFO catálogo informativo\n'
            'erro sem data\n',
            encoding="utf-8",
        )
        outro = pasta / "outro.log"
        outro.write_text('2026-12-10T09:00:00Z ERROR catálogo de outro site\n', encoding="utf-8")
        self.cli("importar", str(self.origem), "--site", "Portal")
        self.cli("importar", str(outro), "--site", "Outro")

    def cli(self, *args):
        return subprocess.run(
            [sys.executable, "-X", "utf8", str(CLI), "--banco", str(self.banco), *args],
            text=True, encoding="utf-8", capture_output=True, check=True, timeout=10,
        ).stdout

    def test_combina_com_filtros_e_preserva_campos_da_linha(self):
        saida = self.cli(
            "pesquisar", "--formato", "jsonl", "--site", "Portal", "--nivel", "ERROR",
            "--texto", "CATÁLOGO", "--desde", "2026-12-10T09:00:00Z",
            "--ate", "2026-12-10T09:00:01Z",
        )
        self.assertEqual([json.loads(linha) for linha in saida.splitlines()], [{
            "data_utc": "2026-12-10T09:00:00.000000+00:00",
            "nivel": "ERROR",
            "origem": str(self.origem.resolve()),
            "linha": 1,
            "mensagem": 'catálogo\t"dentro"',
        }])

    def test_um_objeto_por_linha_na_ordem_da_pesquisa_e_com_limite(self):
        args = ("pesquisar", "--formato", "jsonl", "--site", "Portal", "--nivel", "ERROR")
        self.assertEqual([json.loads(linha)["linha"] for linha in self.cli(*args).splitlines()], [2, 1])
        self.assertEqual(
            [json.loads(linha)["linha"] for linha in self.cli(*args, "--limite", "1").splitlines()], [2],
        )

    def test_data_ausente_vira_null_e_pesquisa_vazia_nao_imprime_texto(self):
        saida = self.cli("pesquisar", "--formato", "jsonl", "--nivel", "POSSIVEL_ERRO")
        self.assertIsNone(json.loads(saida)["data_utc"])
        self.assertEqual(self.cli("pesquisar", "--formato", "jsonl", "--site", "inexistente"), "")
        texto = "Nenhum evento encontrado.\n"
        self.assertEqual(self.cli("pesquisar", "--site", "inexistente"), texto)
        self.assertEqual(self.cli("pesquisar", "--formato", "texto", "--site", "inexistente"), texto)
