"""OpenAI 호환 서버(vLLM)에 동시 요청을 한 번에 보내 첫 토큰까지 시간, 토큰 간 지연, 처리량을 잰다.

동시 요청 수 C마다 요청 C개를 같은 순간에 보내고(한 물결), 모두 끝날 때까지를 한 번의 측정으로 본다.
측정 한 번을 JSON 한 줄로 표준 출력에 쓴다. 진행 메시지는 표준 오류로 보낸다.

    python serve_bench.py --model Qwen/Qwen3-0.6B --concurrency 1,2,4,8,16,32,64 --runs 3 > ../results/<시각>-python-concurrency.jsonl

--trace-out을 주면 요청마다 조각이 도착한 시각(물결 시작부터 초)과 그때까지 만든 토큰 수를 JSON 한 줄씩 그 파일에 덧붙인다.
조각마다 토큰 수를 받으려고 vLLM의 continuous_usage_stats를 켠다(조각 하나에 토큰이 둘 이상 묶여 오는 일이 있어서).
"""
import argparse
import asyncio
import json
import random
import statistics
import sys
import time

import aiohttp

PROMPT = "다음 문장을 이어서 길게 써 줘: 옛날 옛적 작은 마을에"


def log(*a):
    print(*a, file=sys.stderr, flush=True)


async def one_request(session, args, prompt, w0):
    body = {
        "model": args.model,
        "messages": [{"role": "user", "content": prompt}],
        "max_tokens": args.max_tokens,
        "temperature": 0,
        "stream": True,
        "stream_options": {"include_usage": True, "continuous_usage_stats": True},
        "ignore_eos": True,  # vLLM 확장: 끝 토큰이 나와도 max_tokens까지 만든다(출력 길이를 맞춤)
        "chat_template_kwargs": {"enable_thinking": False},
    }
    t0 = time.perf_counter()
    stamps = []  # 내용이 든 조각이 도착한 시각
    points = []  # (물결 시작부터 초, 그때까지 만든 토큰 수): 조각마다
    usage = None
    async with session.post(f"{args.base_url}/v1/chat/completions", json=body) as resp:
        resp.raise_for_status()
        buf = b""
        async for chunk in resp.content.iter_any():
            buf += chunk
            while b"\n\n" in buf:
                event, buf = buf.split(b"\n\n", 1)
                for line in event.split(b"\n"):
                    if not line.startswith(b"data: "):
                        continue
                    data = line[6:]
                    if data == b"[DONE]":
                        continue
                    obj = json.loads(data)
                    if obj.get("usage"):
                        usage = obj["usage"]
                    for ch in obj.get("choices") or []:
                        if (ch.get("delta") or {}).get("content"):
                            now = time.perf_counter()
                            stamps.append(now)
                            done = (obj.get("usage") or {}).get("completion_tokens")
                            points.append([round(now - w0, 6), done if done is not None else len(stamps)])
    t1 = time.perf_counter()
    out_tokens = (usage or {}).get("completion_tokens", len(stamps))
    ttft = stamps[0] - t0 if stamps else None
    tpot = (stamps[-1] - stamps[0]) / (out_tokens - 1) if stamps and out_tokens > 1 else None
    return {"ttft_s": ttft, "tpot_s": tpot, "e2e_s": t1 - t0, "out_tokens": out_tokens,
            "prompt_tokens": (usage or {}).get("prompt_tokens"), "chunks": len(stamps),
            "sent_s": round(t0 - w0, 6), "points": points}


async def wave(args, c):
    timeout = aiohttp.ClientTimeout(total=args.timeout)
    # aiohttp의 기본 연결 상한은 100이라, 그대로 두면 동시 128 중 28개가 클라이언트에서 기다린다(12-10 21:18 발견).
    connector = aiohttp.TCPConnector(limit=0)
    async with aiohttp.ClientSession(timeout=timeout, connector=connector) as session:
        t0 = time.perf_counter()
        # 요청마다 앞에 번호를 붙여 프롬프트가 겹치지 않게 한다(prefix 캐시가 끼어들지 않게).
        res = await asyncio.gather(*(one_request(session, args, f"[{random.random():.6f}] {args.prompt}", t0) for _ in range(c)))
        wall = time.perf_counter() - t0
    return wall, res


def med(xs):
    xs = [x for x in xs if x is not None]
    return statistics.median(xs) if xs else None


async def main():
    p = argparse.ArgumentParser()
    p.add_argument("--base-url", default="http://127.0.0.1:8000")
    p.add_argument("--model", required=True)
    p.add_argument("--concurrency", default="1,2,4,8,16,32,64")
    p.add_argument("--runs", type=int, default=3)
    p.add_argument("--max-tokens", type=int, default=128)
    p.add_argument("--prompt", default=PROMPT)
    p.add_argument("--runtime", default="vllm-metal")
    p.add_argument("--variant", default="concurrency")
    p.add_argument("--timeout", type=float, default=600)
    p.add_argument("--seed", type=int, default=0)
    p.add_argument("--trace-out", default=None, help="요청마다 조각 도착 시각과 토큰 수를 JSONL로 덧붙일 파일")
    args = p.parse_args()
    random.seed(args.seed)
    levels = [int(x) for x in args.concurrency.split(",")]
    for run in range(args.runs + 1):  # run 0은 워밍업
        order = levels[:]
        if run > 0:
            random.shuffle(order)
        for c in order:
            wall, res = await wave(args, c)
            total = sum(r["out_tokens"] for r in res)
            ok = all(r["out_tokens"] == args.max_tokens for r in res)
            rec = {
                "lang": "python", "runtime": args.runtime, "variant": args.variant,
                "model": args.model, "workers": c, "task": "chat-stream", "size": args.max_tokens,
                "params": {"prompt_tokens": med([r["prompt_tokens"] for r in res]), "max_tokens": args.max_tokens},
                "run": run, "wall_s": round(wall, 4), "check": ok,
                "tok_s": round(total / wall, 2),
                "ttft_ms_median": round(med([r["ttft_s"] for r in res]) * 1000, 2),
                "ttft_ms_max": round(max(r["ttft_s"] for r in res if r["ttft_s"] is not None) * 1000, 2),
                "tpot_ms_median": round(med([r["tpot_s"] for r in res]) * 1000, 3),
                "per_req_tok_s_median": round(med([(r["out_tokens"] - 1) / (r["e2e_s"] - r["ttft_s"]) for r in res if r["ttft_s"]]), 2),
                "chunks_median": med([r["chunks"] for r in res]),
            }
            print(json.dumps(rec, ensure_ascii=False), flush=True)
            if args.trace_out:
                with open(args.trace_out, "a") as f:
                    for i, r in enumerate(res):
                        f.write(json.dumps({"run": run, "workers": c, "req": i, "sent_s": r["sent_s"],
                                            "out_tokens": r["out_tokens"], "points": r["points"]}) + "\n")
            log(f"run={run} C={c} tok/s={rec['tok_s']} ttft={rec['ttft_ms_median']}ms tpot={rec['tpot_ms_median']}ms ok={ok}")


if __name__ == "__main__":
    asyncio.run(main())
