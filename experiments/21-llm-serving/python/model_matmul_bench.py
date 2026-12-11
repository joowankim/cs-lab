"""Qwen3-0.6B의 선형 층(linear layer) 행렬 곱을 모두 모아, 토큰 한 개 몫의 시간을 입력 행 수(M)마다 잰다.

층 28개 x 선형 층 7개 + 출력 층 1개 = 197개 행렬 곱을 한 번에 GPU에 보낸다.
가중치는 실제 모델과 같은 모양의 bf16 난수(약 1.2GB). 어텐션 계산, 정규화, 샘플링은 빼고 선형 층만 잰다.
모양별 시간도 따로 잰다(같은 모양 가중치를 층 수만큼 서로 다르게 만들어 캐시 재사용을 막음).

실행: ~/.venv-vllm-metal/bin/python python/model_matmul_bench.py --out results/파일.csv
"""

import argparse
import platform
import statistics
import time

import mlx.core as mx

HIDDEN, LAYERS, VOCAB = 1024, 28, 151936
# (이름, 입력 열 K, 출력 열 N, 모델 안 개수)
SHAPES = [
    ("q", 1024, 2048, LAYERS),
    ("k", 1024, 1024, LAYERS),
    ("v", 1024, 1024, LAYERS),
    ("o", 2048, 1024, LAYERS),
    ("gate", 1024, 3072, LAYERS),
    ("up", 1024, 3072, LAYERS),
    ("down", 3072, 1024, LAYERS),
    ("lm_head", 1024, VOCAB, 1),
]
ROWS = [1, 2, 3, 4, 8, 16, 32, 64]
TRIALS = 15


def median_time(fn):
    for _ in range(3):  # 커널 준비(컴파일) 몫을 빼려고 먼저 실행
        fn()
    samples = []
    for _ in range(TRIALS):
        t0 = time.perf_counter()
        fn()
        samples.append(time.perf_counter() - t0)
    return statistics.median(samples)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out")
    args = ap.parse_args()
    print(f"mlx {mx.__version__}, {platform.platform()}, device {mx.default_device()}")
    weights = {
        name: [mx.random.normal((n, k)).astype(mx.bfloat16) for _ in range(count)]
        for name, k, n, count in SHAPES
    }
    mx.eval(*[w for ws in weights.values() for w in ws])
    lines = ["shape,k,n,count,m,total_us,ratio_to_m1"]
    base = {}
    # 행 수를 큰 쪽부터, 작은 쪽부터 번갈아 돌려 순서 영향을 줄인다
    order = ROWS + ROWS[::-1]
    results = {}
    for m in order:
        xs = {k: mx.random.normal((m, k)).astype(mx.bfloat16) for k in (1024, 2048, 3072)}
        mx.eval(*xs.values())
        for name, k, n, count in SHAPES:
            ws = weights[name]
            t = median_time(lambda: mx.eval(*[xs[k] @ w.T for w in ws]))
            results.setdefault((name, m), []).append(t)
        allw = [(xs[k], w) for name, k, n, c in SHAPES for w in weights[name]]
        t = median_time(lambda: mx.eval(*[x @ w.T for x, w in allw]))
        results.setdefault(("ALL", m), []).append(t)
    for name, k, n, count in SHAPES + [("ALL", 0, 0, 197)]:
        for m in ROWS:
            t = statistics.median(results[(name, m)])
            base.setdefault(name, t)
            line = f"{name},{k},{n},{count},{m},{t * 1e6:.0f},{t / base[name]:.2f}"
            lines.append(line)
            print(line)
    if args.out:
        with open(args.out, "w") as f:
            f.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
