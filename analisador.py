"""Importa arquivos de log e consulta os eventos armazenados em SQLite."""

import argparse
from contextlib import closing
from datetime import datetime, timezone
import glob
import gzip
import hashlib
from io import TextIOWrapper
import json
from pathlib import Path
import re
import sqlite3
import sys
from tempfile import TemporaryFile
import zlib


VERSAO = "1.10.0"

LINHA = re.compile(
    r"(?P<data>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}"
    r"(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})?)\s+"
    r"(?P<colchete>\[)?(?P<nivel>DEBUG|INFO|WARNING|WARN|ERROR|ERR|CRITICAL|FATAL)(?(colchete)\])\s+"
    r"(?P<mensagem>\S.*)"
)

# Python 3.10 aceita frações de três ou seis dígitos em fromisoformat.
FRACAO_ISO = re.compile(r"([T ]\d{2}:\d{2}:\d{2}\.)([0-9]{1,9})(?=Z|[+-]|$)")

ACESSO = re.compile(
    r'^.+? \[(?P<data>[^\]]+)\] "[^"]*" (?P<status>[1-5][0-9]{2}) '
)
NIVEIS = {"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL", "DESCONHECIDO"}
ALIASES = {"WARN": "WARNING", "ERR": "ERROR", "FATAL": "CRITICAL"}
ERRO_TEXTO = re.compile(r"\b(?:error|erro|fatal|critical|exception|exceção|traceback)\b", re.I)

ESQUEMA = """
CREATE TABLE IF NOT EXISTS importacoes (
    id INTEGER PRIMARY KEY,
    origem TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    invalidas INTEGER NOT NULL DEFAULT 0,
    UNIQUE (origem, sha256)
);

CREATE TABLE IF NOT EXISTS sites (
    importacao_id INTEGER NOT NULL REFERENCES importacoes (id),
    site TEXT NOT NULL,
    PRIMARY KEY (importacao_id, site)
);

CREATE TABLE IF NOT EXISTS eventos (
    importacao_id INTEGER NOT NULL REFERENCES importacoes (id),
    linha INTEGER NOT NULL,
    data_utc TEXT NOT NULL,
    nivel TEXT NOT NULL,
    mensagem TEXT NOT NULL,
    PRIMARY KEY (importacao_id, linha)
);
"""


def data_utc(valor):
    try:
        valor = FRACAO_ISO.sub(
            lambda m: m[1] + m[2][:6].ljust(6, "0"), valor, count=1
        )
        data = datetime.fromisoformat(valor.replace("Z", "+00:00"))
        if data.tzinfo is None:
            data = data.replace(tzinfo=timezone.utc)
        return data.astimezone(timezone.utc).isoformat(timespec="microseconds")
    except (ValueError, OverflowError):
        return ""


def limite_utc(valor):
    data = data_utc(valor)
    if not data:
        raise argparse.ArgumentTypeError(
            "use uma data ou data e hora em ISO 8601, por exemplo 2026-12-05T14:00:00Z"
        )
    return data


def interpretar(linha):
    evento = LINHA.fullmatch(linha.strip())
    if evento and (data := data_utc(evento["data"])):
        nivel = ALIASES.get(evento["nivel"], evento["nivel"])
        return data, nivel, evento["mensagem"]

    acesso = ACESSO.match(linha)
    if acesso:
        try:
            data = datetime.strptime(acesso["data"], "%d/%b/%Y:%H:%M:%S %z")
            data = data_utc(data.isoformat())
        except ValueError:
            data = ""
        status = int(acesso["status"])
        nivel = "ERROR" if status >= 500 else "WARNING" if status >= 400 else "INFO"
        return data, nivel, linha

    if linha.lstrip().startswith("{"):
        try:
            registro = json.loads(linha)
        except (ValueError, RecursionError):
            registro = None
        if isinstance(registro, dict):
            nivel = str(registro.get("level") or registro.get("severity") or registro.get("levelname")).upper()
            nivel = ALIASES.get(nivel, nivel)
            status = str(registro.get("status_code") or registro.get("status"))
            if nivel not in NIVEIS and re.fullmatch(r"[1-5][0-9]{2}", status):
                nivel = "ERROR" if status >= "500" else "WARNING" if status >= "400" else "INFO"
            if nivel in NIVEIS:
                data = registro.get("timestamp") or registro.get("time") or registro.get("datetime")
                return data_utc(str(data)), nivel, linha

    nivel = "POSSIVEL_ERRO" if ERRO_TEXTO.search(linha) else "DESCONHECIDO"
    return "", nivel, linha


def expandir_arquivos(argumentos):
    """Lista os arquivos pedidos, expandindo curingas que o terminal não expandiu."""
    arquivos, vistos = [], set()
    for argumento in argumentos:
        texto = str(argumento)
        if argumento.exists() or not any(c in texto for c in "*?["):
            encontrados = [argumento]
        else:
            encontrados = [Path(nome) for nome in sorted(glob.glob(texto)) if Path(nome).is_file()]
            if not encontrados:
                raise FileNotFoundError(f"Nenhum arquivo corresponde a {texto!r}.")
        for arquivo in encontrados:
            chave = arquivo.resolve()
            if chave not in vistos:
                vistos.add(chave)
                arquivos.append(arquivo)
    return arquivos


def importar_varios(banco, arquivos, site):
    """Importa cada arquivo separadamente e devolve quantos falharam."""
    falhas = 0
    for arquivo in arquivos:
        print(f"{str(arquivo)!r}:")
        try:
            importar(banco, arquivo, site)
        except (OSError, UnicodeError) as erro:
            falhas += 1
            print(f"Erro: {erro}", file=sys.stderr)
    if falhas:
        print(f"Arquivos com erro: {falhas} de {len(arquivos)}", file=sys.stderr)
    return falhas


def importar(banco, arquivo, site):
    origem = arquivo.resolve()
    assinatura = hashlib.sha256()
    # O hash e a leitura usam os mesmos bytes, mesmo que o original mude.
    with TemporaryFile(mode="w+b") as copia:
        with origem.open("rb") as fonte:
            while bloco := fonte.read(256 * 1024):
                assinatura.update(bloco)
                copia.write(bloco)
        copia.seek(0)
        try:
            if origem.suffix.lower() == ".gz":
                if copia.read(2) != b"\x1f\x8b":
                    raise gzip.BadGzipFile("Cabeçalho gzip ausente.")
                copia.seek(0)
                dados = gzip.GzipFile(fileobj=copia, mode="rb")
            else:
                dados = copia
            with TextIOWrapper(dados, encoding="utf-8-sig", newline="") as texto:
                # Além de CR/LF, mantém os separadores aceitos por str.splitlines().
                linhas = (linha for trecho in texto for linha in trecho.splitlines())
                salvar_importacao(banco, origem, assinatura.hexdigest(), linhas, site)
        except (gzip.BadGzipFile, EOFError, zlib.error) as erro:
            raise OSError(f"Arquivo gzip inválido ou incompleto: {str(origem)!r}.") from erro


def salvar_importacao(banco, origem, assinatura, linhas, site):
    with banco:
        registro = banco.execute(
            "INSERT INTO importacoes (origem, sha256) VALUES (?, ?) "
            "ON CONFLICT (origem, sha256) DO NOTHING",
            (str(origem), assinatura),
        )
        importacao, = banco.execute(
            "SELECT id FROM importacoes WHERE origem = ? AND sha256 = ?",
            (str(origem), assinatura),
        ).fetchone()
        if site:
            banco.execute("INSERT OR IGNORE INTO sites VALUES (?, ?)", (importacao, site))
        if registro.rowcount == 0:
            print("Este arquivo já foi importado com o mesmo conteúdo.")
            return

        total = sem_classificacao = 0
        for numero, linha in enumerate(linhas, 1):
            if not linha.strip():
                continue
            evento = interpretar(linha)
            if evento[1] in ("POSSIVEL_ERRO", "DESCONHECIDO"):
                sem_classificacao += 1
            banco.execute("INSERT INTO eventos VALUES (?, ?, ?, ?, ?)", (importacao, numero, *evento))
            total += 1

        banco.execute("UPDATE importacoes SET invalidas = ? WHERE id = ?", (sem_classificacao, importacao))
    print(f"Eventos importados: {total} | Linhas sem classificação estruturada: {sem_classificacao}")


def resumir(banco, nivel, site=None):
    escopo = """
        WITH importacoes_do_resumo AS (
            SELECT id, invalidas FROM importacoes
            WHERE :site IS NULL OR id IN (
                SELECT importacao_id FROM sites WHERE site = :site
            )
        )
    """
    parametros = {"site": site, "nivel": nivel}
    for nome, total in banco.execute(
        escopo + """
        SELECT nivel, COUNT(*) FROM eventos
        WHERE importacao_id IN (SELECT id FROM importacoes_do_resumo)
        GROUP BY nivel ORDER BY COUNT(*) DESC, nivel
        """,
        parametros,
    ):
        print(f"{nome}: {total}")

    invalidas, = banco.execute(
        escopo + "SELECT COALESCE(SUM(invalidas), 0) FROM importacoes_do_resumo",
        parametros,
    ).fetchone()
    print(f"Linhas sem classificação estruturada: {invalidas}")

    if nivel:
        print(f"Últimos eventos de nível {nivel} (até 10)")
        for data, mensagem in banco.execute(
            escopo + """
            SELECT data_utc, mensagem FROM eventos
            WHERE nivel = :nivel
              AND importacao_id IN (SELECT id FROM importacoes_do_resumo)
            ORDER BY data_utc DESC, importacao_id DESC, linha DESC LIMIT 10
            """,
            parametros,
        ):
            # Escapa caracteres de controle antes de exibir texto vindo do log.
            print(f"{data} {ascii(mensagem) if not mensagem.isprintable() else mensagem}")


def pesquisar(banco, site, termo, todos, limite, desde=None, ate=None, nivel=None, formato="texto"):
    resultados = banco.execute(
        """
        SELECT e.data_utc, e.nivel, i.origem, e.linha, e.mensagem
        FROM eventos e JOIN importacoes i ON i.id = e.importacao_id
        WHERE ((? IS NULL AND (? OR e.nivel IN ('ERROR', 'CRITICAL', 'POSSIVEL_ERRO')))
              OR e.nivel = ?)
          AND (? IS NULL OR EXISTS (
              SELECT 1 FROM sites s WHERE s.importacao_id = i.id AND s.site = ?
          ))
          AND (? IS NULL OR instr(casefold(e.mensagem), ?) > 0)
          AND (? IS NULL OR e.data_utc >= ?)
          AND (? IS NULL OR (e.data_utc <> '' AND e.data_utc < ?))
        ORDER BY CASE e.nivel WHEN 'CRITICAL' THEN 0 WHEN 'ERROR' THEN 1
                              WHEN 'POSSIVEL_ERRO' THEN 2 ELSE 3 END,
                 e.data_utc DESC, i.id DESC, e.linha DESC
        LIMIT ?
        """,
        (
            nivel, todos, nivel, site, site, termo, termo.casefold() if termo else termo,
            desde, desde, ate, ate, limite,
        ),
    )
    encontrou = False
    for data, nivel, origem, linha, mensagem in resultados:
        encontrou = True
        if formato == "jsonl":
            print(json.dumps({
                "data_utc": data or None,
                "nivel": nivel,
                "origem": origem,
                "linha": linha,
                "mensagem": mensagem,
            }, ensure_ascii=True))
        else:
            print(f"{data or 'sem data'} {nivel} {origem!r}:{linha} "
                  f"{mensagem if mensagem.isprintable() else repr(mensagem)}")
    if not encontrou and formato == "texto":
        print("Nenhum evento encontrado.")


def abrir_banco_para_consulta(caminho):
    uri = caminho.absolute().as_uri() + "?mode=ro"
    try:
        return sqlite3.connect(uri, uri=True)
    except sqlite3.OperationalError as erro:
        if not caminho.exists():
            raise FileNotFoundError(
                f"Banco não encontrado: {str(caminho)!r}. "
                "Confira --banco ou use importar para criar o banco."
            ) from erro
        raise


def saida_utf8():
    """Usa UTF-8 na saída redirecionada, mesmo com a página de código do Windows."""
    for fluxo in (sys.stdout, sys.stderr):
        codificacao = (getattr(fluxo, "encoding", None) or "").replace("-", "").lower()
        if codificacao != "utf8" and hasattr(fluxo, "reconfigure"):
            fluxo.reconfigure(encoding="utf-8")


def main():
    saida_utf8()
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--version", action="version", version=VERSAO,
                     help="Mostrar a versão e sair")
    cli.add_argument("--banco", type=Path, default=Path("logs.sqlite3"))
    comandos = cli.add_subparsers(dest="comando", required=True)
    entrada = comandos.add_parser(
        "importar", help="Importar logs UTF-8, simples ou compactados em .gz",
    )
    entrada.add_argument(
        "arquivos", type=Path, nargs="+", metavar="arquivo",
        help="Um ou mais arquivos; aceita curingas como \"logs/portal.log*\"",
    )
    entrada.add_argument("--site", help="Nome do site de origem")
    consulta = comandos.add_parser("pesquisar", help="Pesquisar erros e possíveis erros")
    consulta.add_argument("--site")
    consulta.add_argument("--texto", help="Buscar pelas palavras na mensagem")
    selecao_nivel = consulta.add_mutually_exclusive_group()
    selecao_nivel.add_argument("--todos", action="store_true", help="Incluir todos os níveis")
    selecao_nivel.add_argument(
        "--nivel", type=str.upper, choices=sorted(NIVEIS | {"POSSIVEL_ERRO"}),
        help="Incluir apenas eventos do nível escolhido",
    )
    consulta.add_argument("--limite", type=int, default=30)
    consulta.add_argument(
        "--formato", choices=("texto", "jsonl"), default="texto",
        help="Formato de saída: texto legível (padrão) ou um objeto JSON por linha",
    )
    consulta.add_argument("--desde", type=limite_utc, help="Início inclusivo em ISO 8601 (UTC sem fuso)")
    consulta.add_argument("--ate", type=limite_utc, help="Fim exclusivo em ISO 8601 (UTC sem fuso)")

    resumo = comandos.add_parser("resumo", help="Contar eventos por nível")
    resumo.add_argument("--site", help="Restringir o resumo ao site escolhido")
    resumo.add_argument("--nivel", type=str.upper, choices=("DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"))
    args = cli.parse_args()

    if args.comando == "pesquisar":
        if args.limite < 1:
            consulta.error("--limite deve ser maior que zero")
        if args.desde and args.ate and args.desde >= args.ate:
            consulta.error("--desde deve ser anterior a --ate")

    try:
        if args.comando == "importar":
            with closing(sqlite3.connect(args.banco)) as banco:
                banco.execute("PRAGMA foreign_keys = ON")
                banco.executescript(ESQUEMA)
                arquivos = expandir_arquivos(args.arquivos)
                if len(arquivos) == 1:
                    importar(banco, arquivos[0], args.site)
                elif importar_varios(banco, arquivos, args.site):
                    cli.exit(1)
            return

        with closing(abrir_banco_para_consulta(args.banco)) as banco:
            if args.comando == "pesquisar":
                banco.create_function("casefold", 1, str.casefold)
                pesquisar(
                    banco, args.site, args.texto, args.todos, args.limite,
                    args.desde, args.ate, nivel=args.nivel, formato=args.formato,
                )
            else:
                resumir(banco, args.nivel, site=args.site)
    except (OSError, UnicodeError, sqlite3.Error) as erro:
        cli.exit(1, f"Erro: {erro}\n")


if __name__ == "__main__":
    main()
