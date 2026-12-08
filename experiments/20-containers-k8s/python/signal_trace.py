"""묶음 ①: SIGTERM 하나만 보낸 뒤 어느 프로세스가 반응하고 어떤 순서로 끝나는지 본다.

호스트에서 실행한다. docker stop 대신 docker kill --signal TERM으로 SIGTERM만 보내고(SIGKILL은 보내지 않음),
0.5초마다 docker top(프로세스 목록)과 로그를 찍는다. 처리 중인 요청 하나(GET /work?s=3)를 두고 시작한다.
  python python/stop_bench.py 와 같은 이미지(e20-app:shell, e20-app:exec)를 쓴다.
표준 출력에는 관찰 한 번을 JSON 한 줄로 쓴다.
"""

import json
import subprocess
import sys
import threading
import time
import urllib.request

PORT = 18001


def sh(*args, check=True):
    return subprocess.run(args, capture_output=True, text=True, check=check)


def trace(variant, seconds=6.0):
    name = f"e20-trace-{variant}"
    sh("docker", "rm", "-f", name, check=False)
    sh("docker", "run", "-d", "--name", name, "-p", f"{PORT}:8000", f"e20-app:{variant}")
    while "ready" not in sh("docker", "logs", name).stdout:
        time.sleep(0.1)
    client = {}

    def request():
        t0 = time.monotonic()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/work?s=3", timeout=30) as r:
                client["status"] = r.status
        except Exception as e:
            client["error"] = type(e).__name__
        client["done_at_s"] = round(time.monotonic() - t0, 2)

    th = threading.Thread(target=request)
    th.start()
    time.sleep(0.5)
    snaps = []
    t0 = time.monotonic()
    sh("docker", "kill", "--signal", "TERM", name)
    while time.monotonic() - t0 < seconds:
        top = sh("docker", "top", name, "-o", "pid,ppid,stat,args", check=False)
        running = top.returncode == 0
        snaps.append({
            "t_s": round(time.monotonic() - t0, 2),
            "procs": top.stdout.strip().splitlines()[1:] if running else [],
            "container_running": running,
            "logs": sh("docker", "logs", name).stdout.split(),
        })
        time.sleep(0.5)
    th.join()
    state = json.loads(sh("docker", "inspect", "-f", "{{json .State}}", name).stdout)
    sh("docker", "rm", "-f", name, check=False)
    return {"variant": variant, "signal": "SIGTERM only", "exit_code": state["ExitCode"],
            "running_after": state["Running"], "client": client, "snaps": snaps}


if __name__ == "__main__":
    for v in sys.argv[1:] or ["shell", "exec"]:
        print(json.dumps(trace(v), ensure_ascii=False), flush=True)
