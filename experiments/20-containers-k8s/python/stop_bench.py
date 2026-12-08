"""묶음 ①: docker stop에 걸린 시간을 CMD 형식과 처리 중인 요청 유무로 잰다.

호스트(맥)에서 실행한다. 표준 출력에는 측정 한 번을 JSON 한 줄로 쓴다.
  uv run --python 3.14 python/stop_bench.py --runs 3 > results/<시각>-python-stop.jsonl
조건: variant(shell|exec|shell-init; -init은 docker run --init) × inflight(0|1), 조건마다 run 0(워밍업) + 본 측정 --runs 번, 순서는 run마다 섞는다.
inflight=1이면 docker stop 직전에 GET /work?s=<work_s> 요청 하나를 보내 처리 중으로 만든다.
"""

import argparse
import os
import json
import random
import subprocess
import sys
import threading
import time
import urllib.request

PORT = 18000


def sh(*args, check=True):
    return subprocess.run(args, capture_output=True, text=True, check=check)


def build(variant):
    """이미지를 만든다. BASE 환경 변수로 기반 이미지를 바꿀 수 있다(Docker Hub가 막힌 곳에서 미러를 쓸 때)."""
    args = ["docker", "build", "-q", "-t", f"e20-app:{variant}", "-f", f"docker/Dockerfile.{variant}"]
    if os.environ.get("BASE"):
        args += ["--build-arg", f"BASE={os.environ['BASE']}"]
    sh(*args, ".")


def wait_ready(name, timeout=20):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if "ready" in sh("docker", "logs", name).stdout:
            return
        time.sleep(0.1)
    raise RuntimeError(f"{name} not ready")


def one(image, variant, inflight, work_s, run):
    name = f"e20-{variant}-{inflight}-{run}"
    sh("docker", "rm", "-f", name, check=False)
    extra = ["--init"] if variant.endswith("-init") else []  # --init: Docker가 tini를 PID 1에 넣는다
    sh("docker", "run", "-d", "--name", name, *extra, "-p", f"{PORT}:8000", image)
    wait_ready(name)
    pid1 = sh("docker", "top", name, "-o", "pid,ppid,args").stdout.strip().splitlines()[1:]
    client = {}

    def request():
        t0 = time.monotonic()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/work?s={work_s}", timeout=30) as r:
                client["status"] = r.status
        except Exception as e:  # 연결이 끊기면 여기로 온다
            client["error"] = type(e).__name__
        client["client_s"] = round(time.monotonic() - t0, 3)

    th = None
    if inflight:
        th = threading.Thread(target=request)
        th.start()
        time.sleep(0.5)  # 요청이 서버에 닿아 처리 중이 되도록
    t0 = time.monotonic()
    sh("docker", "stop", name)  # 기본: SIGTERM, 10초 뒤 SIGKILL
    wall = time.monotonic() - t0
    if th:
        th.join()
    state = json.loads(sh("docker", "inspect", "-f", "{{json .State}}", name).stdout)
    logs = sh("docker", "logs", name).stdout
    sh("docker", "rm", "-f", name, check=False)
    return {
        "lang": "python",
        "runtime": image,
        "variant": variant,
        "model": "docker-stop",
        "workers": 1,
        "task": "stop",
        "size": 1,
        "params": {"inflight": inflight, "work_s": work_s if inflight else 0},
        "run": run,
        "wall_s": round(wall, 3),
        "check": {
            "exit_code": state["ExitCode"],
            "oom_killed": state["OOMKilled"],
            "log_shutting_down": "shutting down" in logs,
            "log_bye": "bye" in logs,
            "client": client or None,
        },
        "top": pid1,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", type=int, default=3)
    ap.add_argument("--work-s", type=float, default=3.0)
    ap.add_argument("--variants", default="shell,exec")
    a = ap.parse_args()
    conds = [(v, i) for v in a.variants.split(",") for i in (0, 1)]
    for v in {v.removesuffix("-init") for v in a.variants.split(",")}:
        print(f"build {v}", file=sys.stderr)
        build(v)
    for run in range(a.runs + 1):
        order = conds[:]
        random.shuffle(order)
        for v, i in order:
            print(f"run {run} {v} inflight={i}", file=sys.stderr)
            print(json.dumps(one(f"e20-app:{v.removesuffix('-init')}", v, i, a.work_s, run), ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
