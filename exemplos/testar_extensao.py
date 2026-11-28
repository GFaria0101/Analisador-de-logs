"""Serve uma página local com erros intencionais para testar a extensão."""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit
import webbrowser


class PaginaDeTeste(BaseHTTPRequestHandler):
    def do_GET(self):
        rota = urlsplit(self.path).path
        if rota in ("/", "/teste/relatorio"):
            status = 200
            tipo = "text/html"
            corpo = Path(__file__).with_name("teste-extensao.html").read_bytes()
        elif rota == "/teste/iframe":
            status, tipo = 200, "text/html"
            corpo = b"<title>Iframe de teste</title><script>console.error('Erro no iframe de teste')</script>"
        elif rota == "/teste/worker.js":
            status, tipo = 200, "application/javascript"
            corpo = b"console.error('Erro no Web Worker de teste'); throw new Error('Falha do worker');"
        elif rota == "/teste/http-500":
            status, tipo, corpo = 500, "text/plain", b"Erro 500 de teste"
        elif rota == "/favicon.ico":
            status, tipo, corpo = 204, "image/x-icon", b""
        else:
            status, tipo, corpo = 404, "text/plain", b"Erro 404 de teste"

        self.send_response(status)
        self.send_header("Content-Type", f"{tipo}; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(corpo)))
        self.end_headers()
        self.wfile.write(corpo)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--abrir", action="store_true", help="Abrir no navegador padrão.")
    args = parser.parse_args()

    try:
        servidor = ThreadingHTTPServer(("127.0.0.1", 8765), PaginaDeTeste)
    except OSError as erro:
        parser.exit(1, f"Não foi possível iniciar o servidor na porta 8765: {erro}\n")

    with servidor:
        endereco = "http://127.0.0.1:8765/"
        print(f"Abra {endereco} no Chrome ou Edge. Ctrl+C encerra.", flush=True)
        if args.abrir:
            Thread(target=webbrowser.open, args=(endereco,), daemon=True).start()
        try:
            servidor.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
