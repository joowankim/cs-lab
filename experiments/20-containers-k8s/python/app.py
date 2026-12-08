"""실험 20 묶음 ①의 API 서버.

GET /work?s=3 은 s초 동안 일하는 요청이다(처리 중인 요청을 만들려고 쓴다).
SIGTERM이 전달되면 "shutting down"을 찍고 새 요청을 받지 않으며,
처리 중인 요청을 마친 뒤 "bye"를 찍고 끝난다(graceful shutdown).
"""

import signal
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        query = parse_qs(urlparse(self.path).query)
        seconds = float(query.get("s", ["0"])[0])
        time.sleep(seconds)
        body = b"ok\n"
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(("0.0.0.0", 8000), Handler)
server.daemon_threads = False  # server_close()가 처리 중인 요청 스레드를 기다리게 한다


def on_sigterm(signum, frame):
    print("shutting down", flush=True)
    # serve_forever()가 도는 메인 스레드에서 shutdown()을 부르면 서로 기다려 멈추므로 다른 스레드에서 부른다
    threading.Thread(target=server.shutdown).start()


signal.signal(signal.SIGTERM, on_sigterm)
print("ready", flush=True)
server.serve_forever()  # shutdown()이 불리면 새 요청 받기를 멈추고 돌아온다
server.server_close()  # 처리 중인 요청이 끝날 때까지 기다린다
print("bye", flush=True)
