"""준비 상태 검사 실험용 웹 앱. GET / 는 파드 이름을, GET /ready 는 /tmp/down 이 있으면 503, 없으면 200을 돌려준다."""
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

NAME = os.environ.get("HOSTNAME", "?")


class H(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/ready":
            code = 503 if os.path.exists("/tmp/down") else 200
        else:
            code = 200
        body = f"{NAME}\n".encode()
        self.send_response(code)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


ThreadingHTTPServer(("0.0.0.0", 8000), H).serve_forever()
