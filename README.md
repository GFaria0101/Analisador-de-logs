# Log Analyzer

[![Testes](https://github.com/GFaria0101/Analisador-de-logs/actions/workflows/testes.yml/badge.svg)](https://github.com/GFaria0101/Analisador-de-logs/actions/workflows/testes.yml)

**English** · [Português (Brasil)](README.pt-BR.md)

Import application logs into SQLite and summarize events by severity. The command-line tool requires Python 3.10 or later and uses the standard library.

Run `python analisador.py --version` to identify your copy without opening a database. From release `v1.4.1` onward, this number matches the browser extension version and the [GitHub release](https://github.com/GFaria0101/Analisador-de-logs/releases) (without the `v` prefix).

From the project directory:

```bash
python analisador.py importar exemplos/aplicacao.log
python analisador.py resumo --nivel ERROR
```

The default database is `logs.sqlite3` in the current directory. Use `--banco caminho.sqlite3` before a subcommand to select a different database. Only `importar` creates a database. `pesquisar` and `resumo` open the existing database read-only and exit with an error if it is missing.

## Input format

Use a UTF-8 file with one event per line. Each event has a timestamp, a level (optionally in brackets), and a message.

```text
2026-11-23T09:02:00Z [ERROR] Tempo limite ao consultar o catálogo
```

Timestamps accept up to nine fractional digits. The database and time filters use microsecond precision, dropping digits after the sixth. Timestamps without a time zone are treated as UTC. The tool normalizes `WARN` to `WARNING`, ignores blank lines, and keeps unrecognized lines searchable.

Imports are tracked by file path and content. Reimporting an unchanged file leaves totals unchanged. A modified file is imported as a new full version, so use closed log files to avoid counting events twice.

Large files are processed in chunks without loading the entire log into memory. For duplicate detection, the tool may use space in the system temporary directory up to the size of the log.

Import rotated gzip logs directly, for example: `python analisador.py importar portal.log.1.gz --site Portal`. The contents must be UTF-8. Results show the compressed file as the source, and duplicate detection uses that file’s bytes.

To import several files at once, list them in one command or use a quoted pattern, which also works in PowerShell and Command Prompt:

```bash
python analisador.py importar portal.log portal.log.1 portal.log.2.gz --site Portal
python analisador.py importar "logs/portal.log*" --site Portal
```

Each file is imported separately, with the same duplicate rules. A file listed twice is imported once. If one file fails, the others are still imported; at the end, the program reports how many failed and exits with an error. A pattern that matches no files stops the command before anything is imported.

## Search by site

Export or copy a closed log file from the server or hosting platform. Import it under the site name:

```bash
python analisador.py importar "/caminho/site.log" --site "Portal"
python analisador.py resumo --site "Portal" --nivel ERROR
python analisador.py pesquisar --site "Portal"
python analisador.py pesquisar --site "Portal" --nivel WARNING --texto "pagamento"
```

For counts and recent events from just one site, use `resumo --site`. With no site selected, the summary covers all imports.

Results prioritize critical events and errors, then possible errors identified through keywords. Use `--nivel` for exactly one severity or `--todos` for all severities; the two options cannot be combined. Each result includes its source and line number. Omit `--site` to search every import. Use `--limite` to change the default maximum of 30 results.

The tool also accepts common Nginx/Apache access logs (HTTP 5xx as errors and 4xx as warnings) and newline-delimited JSON with recognized level or status fields. Unknown UTF-8 lines remain searchable with `--todos`; terms such as “erro” and “exception” classify them as possible errors. Lines with no recognized timestamp are marked “sem data”.

Collection is file-based. Server-side logs require access to the hosting platform or server. Browser errors require an export or instrumentation. If an older version discarded lines, recover them by importing the original files into a new database.

For scripts, use `python analisador.py pesquisar --site "Portal" --formato jsonl` to print one JSON object per line. Each object has `data_utc`, `nivel`, `origem`, `linha`, and `mensagem`. Missing timestamps are `null`; no matches produce no output. Filters, order, and limits stay the same. The default format is still human-readable text. Review messages and local file paths before sharing the output.

Output is always written as UTF-8, so redirecting results to a file (for example `> results.txt`) keeps characters that the Windows code page cannot represent.

## Search by time range

Use the start and end of an incident to narrow the results. Both limits are optional and can be combined with site, text, and severity filters:

```bash
python analisador.py pesquisar --site "Portal" --desde 2026-12-05T14:00:00Z --ate 2026-12-05T14:30:00Z
```

`--desde` includes the start; `--ate` excludes the end. Use ISO 8601 dates or timestamps. Dates alone start at midnight, and timestamps with no offset use UTC. Events with no recognized timestamp are excluded when a time filter is active. Without a time filter they remain searchable.

## Capture page errors in Chrome or Edge

1. Open `chrome://extensions` or `edge://extensions` (version 125 or later).
2. Enable **Developer mode**, choose **Load unpacked**, and select `extensao`.
3. Open the site and click **Analisador de Logs** in the extensions toolbar. The panel shows the active tab's title and domain.
4. Click **Recarregar e analisar** (Reload and analyze). The browser displays a debugging notice while the extension watches the first 10 seconds.

The panel groups repeated events. It reports JavaScript exceptions, console errors, browser errors, failed requests, and HTTP codes. HTTP 4xx responses are warnings. If developer tools are already debugging the tab, close them and retry. Results remain available when reopening the panel in the same tab during the browser session. For server-side logs, use file import.

### Capture while using a page

Click **Iniciar captura** (Start capture), close the panel, and reproduce the issue in the same tab. Reload the tab if the problem occurs on page load. When done, reopen the panel and select **Parar captura** (Stop capture). Capture continues until you stop it, close the tab, or the browser ends debugging. Repeated events are grouped, and distinct events are kept.

### Local test page

On Windows, extract the ZIP and run `Iniciar-teste-Windows.cmd` with Python 3 installed. If the default browser does not have the extension, copy the URL from the terminal to the right browser. On other systems, run `python exemplos/testar_extensao.py` from the project directory and open <http://127.0.0.1:8765/> in the browser with the extension.

Use **Recarregar e analisar** for page-load errors or **Iniciar captura** to test the buttons. Expect console errors, JavaScript exceptions, HTTP 500 errors, and HTTP 404 warnings. Stop the local server with Ctrl+C.

### Interpret the results

Each event includes its time, active route, and, when available, the function, file, line, and column. For network and HTTP errors, the panel includes the request method, URL, and resource type when the browser provides them. It also shows the original route when the request started on another screen.

If an event occurs within five seconds of an observed navigation, the panel shows that navigation and elapsed time. Visual changes without a route change may go undetected. A 5xx response identifies the class of failure reported by a service or intermediary; look up the timestamp and endpoint in server logs for the underlying cause.

On the test page, start manual capture and click **Mudar de rota e gerar HTTP 500**. The panel should show the new route, recent navigation, and the request `GET /teste/http-500`.

### Export a report with clicks and screenshots

1. Start manual capture and reproduce the issue in the same tab.
2. When an error or HTTP warning is recorded, the analyzer automatically requests a screenshot of the visible area. Identical grouped events share the first screenshot.
3. Stop capture and select **Exportar relatório (HTML + HAR)** to download two files with the same base name: the offline HTML report with images and a HAR containing the HTTP/HTTPS requests observed during capture. If the browser blocks the second download, select **Baixar somente o HAR** (Download HAR only).

Reports include the last 80 main-page clicks with timestamps, elements, and labels when available. An event may include the last observed click up to 15 seconds earlier as a reproduction clue. Clicks in iframes may be absent, and the extension does not record text typed into fields.

Numbered red circles mark up to six recent clicks. When the route or visible area changes, the report can include both the marked click screenshot and the screenshot after the error. The extension stores the last tab screenshot temporarily during capture and exports only images associated with events. Screenshots are reduced when needed and subject to per-capture limits. If the browser declines a screenshot or a limit is reached, the panel shows why. To try full navigation, click **Abrir outra página e gerar erros** on the test page while capture is active. Screenshots may contain sensitive information visible in the tab. Review the report before sharing. The browser generates the report locally.

The HAR includes the first 500 observed HTTP/HTTPS requests from the tab and the contexts it already tracks, with method, URL without parameters, status when available, and approximate timing. It omits headers, cookies, URL credentials, and request and response bodies. The host and path may still contain sensitive information: review the file before sharing. Start a new capture to include a HAR with a report from an older version.

### Console and network coverage

The extension captures errors the browser exposes to the analyzed tab, including associated iframes and workers. Reports show context, source, and available stack frames. A single failure can appear in both Console and network results.

Earlier events appear only if the browser still retains them and are labeled as preceding the capture. Server log files and browser contexts not exposed to the extension still require other sources. Use **Gerar erros no iframe e no worker** on the test page to exercise iframe and worker reporting.
