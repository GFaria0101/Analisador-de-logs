"""Serve uma página local com erros intencionais para testar a extensão."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


class PaginaDeTeste(BaseHTTPRequestHandler):
    def do_GET(self):
        rota = urlsplit(self.path).path
        if rota == "/":
            status = 200
            tipo = "text/html"
            corpo = Path(__file__).with_name("teste-extensao.html").read_bytes()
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


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 8765), PaginaDeTeste) as servidor:
        print("Abra http://127.0.0.1:8765/ no navegador. Ctrl+C encerra.", flush=True)
        try:
            servidor.serve_forever()
        except KeyboardInterrupt:
            pass
