"""스트리밍 답을 받다가 중간에 연결을 끊고, 그 뒤 vLLM이 토큰을 얼마나 더 만드는지 잰다.

경로 셋을 차례로 잰다: vLLM에 바로 연결(direct), relay_server.py의 /pass, /queue.
vLLM의 /metrics에서 만든 토큰 수(vllm:generation_tokens_total)와 실행 중인 요청 수(vllm:num_requests_running)를 읽는다.

실행: python cancel_bench.py --model Qwen/Qwen3-0.6B --out ../results/파일.csv
"""

import argparse
import json
import statistics
import time

import httpx

ap = argparse.ArgumentParser()
ap.add_argument("--vllm", default="http://127.0.0.1:8000")
ap.add_argument("--relay", default="http://127.0.0.1:8100")
ap.add_argument("--model", required=True)
ap.add_argument("--max-tokens", type=int, default=1000)
ap.add_argument("--cut-after", type=int, default=100)
ap.add_argument("--runs", type=int, default=5)
ap.add_argument("--out")
args = ap.parse_args()

PATHS = {
    "direct": f"{args.vllm}/v1/chat/completions",
    "pass": f"{args.relay}/pass",
    "queue": f"{args.relay}/queue",
}


def metrics(client):
    out = {"vllm:generation_tokens_total": 0.0, "vllm:num_requests_running": 0.0}
    for line in client.get(f"{args.vllm}/metrics").text.splitlines():
        name = line.split("{")[0].split(" ")[0]
        if name in out:
            out[name] += float(line.rsplit(" ", 1)[1])
    return out["vllm:generation_tokens_total"], out["vllm:num_requests_running"]


def one(client, url):
    body = {
        "model": args.model,
        "messages": [{"role": "user", "content": f"{time.time_ns()} 바다에 대한 긴 이야기를 써 줘."}],
        "max_tokens": args.max_tokens,
        "ignore_eos": True,
        "stream": True,
        "stream_options": {"include_usage": True, "continuous_usage_stats": True},
    }
    before, _ = metrics(client)
    got = 0
    with httpx.Client(timeout=None) as user:  # 요청마다 새 연결을 쓰고, 나가면서 끊는다
        with user.stream("POST", url, json=body) as r:
            r.raise_for_status()
            for line in r.iter_lines():
                if not line.startswith("data: {"):
                    continue
                got = (json.loads(line[6:]).get("usage") or {}).get("completion_tokens", got)
                if got >= args.cut_after:
                    break
    cut = time.perf_counter()
    idle = 0
    while idle < 3:  # 실행 중인 요청이 세 번 잇달아 0이면 끝난 것으로 본다
        made, running = metrics(client)
        if running == 0:
            ended = ended if idle else time.perf_counter()
            idle += 1
        else:
            idle = 0
        time.sleep(0.05)
    return got, metrics(client)[0] - before, ended - cut


rows = ["path,run,received_tokens,generated_tokens,seconds_after_cut"]
with httpx.Client(timeout=30) as client:
    one(client, PATHS["direct"])  # 워밍업
    summary = {}
    for run in range(1, args.runs + 1):
        for name, url in PATHS.items():
            got, made, sec = one(client, url)
            summary.setdefault(name, []).append((made, sec))
            rows.append(f"{name},{run},{got},{made:.0f},{sec:.2f}")
            print(rows[-1])
for name, xs in summary.items():
    print(f"{name}: 만든 토큰 중앙값 {statistics.median(x[0] for x in xs):.0f}, 끊은 뒤 {statistics.median(x[1] for x in xs):.2f}초")
if args.out:
    with open(args.out, "w") as f:
        f.write("\n".join(rows) + "\n")
