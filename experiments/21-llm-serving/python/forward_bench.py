"""서버(vllm-metal) 없이 mlx_lm으로 Qwen3-0.6B 디코딩 스텝 한 번의 시간을 동시 요청 수(B)마다 잰다.

토큰 간격 = 모델 계산(GPU) + 그 밖(스케줄러, 입력 준비, 샘플링 등)이라고 보고,
모델 계산만 따로 재서 서버에서 잰 토큰 간격과 비교한다.

나눠 재는 것:
- forward: 모델 전체(선형 층 + 어텐션 + 층 정규화·RoPE + 출력 층) 한 스텝. 어텐션은 mlx_lm 기본(mx.fast.scaled_dot_product_attention).
- sample: 출력 층 점수 (B, 151936)에서 토큰 고르기(argmax, 그리고 온도 1 확률 샘플링).

질문 46토큰을 B개 같은 길이로 넣고(프리필), 디코딩 스텝을 STEPS번 돌려 스텝마다 시간을 잰 뒤 중앙값을 쓴다.

실행: ~/.venv-vllm-metal/bin/python python/forward_bench.py --out results/파일.csv
"""

import argparse
import platform
import statistics
import time

import mlx.core as mx
from mlx_lm import load
from mlx_lm.models.cache import make_prompt_cache

MODEL = "Qwen/Qwen3-0.6B"
BATCHES = [1, 2, 3, 4, 8, 16, 32, 64]
PROMPT_LEN = 46
STEPS = 64


def bench(model, b):
    cache = make_prompt_cache(model)
    prompt = mx.random.randint(0, 1000, (b, PROMPT_LEN))
    logits = model(prompt, cache=cache)
    mx.eval(logits)
    tok = mx.argmax(logits[:, -1, :], axis=-1)[:, None]
    mx.eval(tok)
    fwd, smp_argmax, smp_cat = [], [], []
    for _ in range(STEPS):
        t0 = time.perf_counter()
        logits = model(tok, cache=cache)[:, -1, :]
        mx.eval(logits)
        t1 = time.perf_counter()
        tok = mx.argmax(logits, axis=-1)
        mx.eval(tok)
        t2 = time.perf_counter()
        mx.eval(mx.random.categorical(logits))
        t3 = time.perf_counter()
        tok = tok[:, None]
        fwd.append(t1 - t0)
        smp_argmax.append(t2 - t1)
        smp_cat.append(t3 - t2)
    skip = 5  # 처음 몇 스텝은 커널 준비 몫이 섞여 뺀다
    med = lambda xs: statistics.median(xs[skip:]) * 1e3
    return med(fwd), med(smp_argmax), med(smp_cat)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out")
    args = ap.parse_args()
    print(f"mlx {mx.__version__}, {platform.platform()}, device {mx.default_device()}")
    model, _ = load(MODEL)
    lines = ["batch,forward_ms,argmax_ms,categorical_ms"]
    results = {}
    for b in BATCHES + BATCHES[::-1]:  # 작은 쪽부터, 큰 쪽부터 한 번씩
        results.setdefault(b, []).append(bench(model, b))
    for b in BATCHES:
        cols = [statistics.median(r[i] for r in results[b]) for i in range(3)]
        line = f"{b}," + ",".join(f"{c:.2f}" for c in cols)
        lines.append(line)
        print(line)
    if args.out:
        with open(args.out, "w") as f:
            f.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
