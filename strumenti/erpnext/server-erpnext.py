"""Prototipo collegato a ERPNext: http://localhost:8081

Serve le pagine di prototipo/ e passa a ERPNext (http://localhost:8080) le richieste /api/...
Così pagine e ERPNext hanno lo stesso indirizzo: ognuno entra con il suo utente ERPNext (cookie di sessione)
e la chiave API non serve nelle pagine. Nessun file di ERPNext viene toccato.

Uso:  python3 strumenti/erpnext/server-erpnext.py   (poi aprire http://localhost:8081)
"""
import http.client
import http.server
import pathlib
import socketserver
import sys
import urllib.parse

PORTA = 8081
ERPNEXT = urllib.parse.urlparse("http://localhost:8080")
CARTELLA = pathlib.Path(__file__).resolve().parents[2] / "prototipo"
VERSO_ERPNEXT = ("/api/", "/app", "/private/files/", "/files/")
INTESTAZIONI = ("cookie", "content-type", "accept", "x-frappe-csrf-token", "x-requested-with", "accept-language")


class Gestore(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(CARTELLA), **k)

    def log_message(self, formato, *args):
        if "/api/" in (self.path or "") and not str(args[1]).startswith("2"):
            sys.stderr.write("%s %s\n" % (self.command, formato % args))

    def end_headers(self):
        if not self.path.startswith(VERSO_ERPNEXT):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _passa(self):
        corpo = None
        if self.headers.get("Content-Length"):
            corpo = self.rfile.read(int(self.headers["Content-Length"]))
        h = {k: v for k, v in self.headers.items() if k.lower() in INTESTAZIONI}
        h["Host"] = ERPNEXT.netloc
        con = http.client.HTTPConnection(ERPNEXT.hostname, ERPNEXT.port, timeout=300)
        try:
            con.request(self.command, self.path, body=corpo, headers=h)
            r = con.getresponse()
            dati = r.read()
        except OSError as e:
            self.send_error(502, f"ERPNext non risponde su {ERPNEXT.geturl()} ({e})")
            return
        finally:
            con.close()
        self.send_response(r.status)
        for k, v in r.getheaders():
            if k.lower() in ("content-type", "set-cookie", "location", "content-disposition"):
                self.send_header(k, v)
        self.send_header("Content-Length", str(len(dati)))
        self.end_headers()
        self.wfile.write(dati)

    def do_GET(self):
        if self.path.startswith(VERSO_ERPNEXT):
            return self._passa()
        if self.path in ("/", "/index.html"):
            self.send_response(302)
            self.send_header("Location", "/login.html")
            self.end_headers()
            return
        super().do_GET()

    def do_POST(self):
        return self._passa() if self.path.startswith(VERSO_ERPNEXT) else self.send_error(405)

    do_PUT = do_DELETE = do_POST


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    print(f"Prototipo collegato a ERPNext: http://localhost:{PORTA}  (pagine da {CARTELLA}, ERPNext {ERPNEXT.geturl()})")
    Server(("127.0.0.1", PORTA), Gestore).serve_forever()
