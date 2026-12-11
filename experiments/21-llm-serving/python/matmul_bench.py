"""선형 층(linear layer) 행렬 곱 하나의 시간을 입력 행 수(M)마다 잰다.

서버 없이 MLX만 쓴다. 디코딩 한 스텝에서 요청 수 = 입력 행 수다.
가중치는 bf16, 모양은 Qwen3-0.6B의 MLP 층(1024 -> 3072, 3072 -> 1024).

실행: ~/.venv-vllm-metal/bin/python python/matmul_bench.py [--out results/파일.csv]
"""

import argparse
import platform
import statistics
import time

import mlx.core as mx

SHAPES = [(1024, 3072), (3072, 1024)]  # (입력 열 K, 출력 열 N)
ROWS = [1, 2, 3, 4, 8, 16, 32, 64]
LAYERS = 28  # Qwen3-0.6B 층 수. 층마다 다른 가중치를 써서 캐시에 남은 값을 다시 읽지 않게 한다
TRIALS = 21  # 잰 횟수, 중앙값을 쓴다


def time_one(m, k, n):
    x = mx.random.normal((m, k)).astype(mx.bfloat16)
    ws = [mx.random.normal((n, k)).astype(mx.bfloat16) for _ in range(LAYERS)]
    mx.eval(x, *ws)

    def run():
        # 행렬 곱 LAYERS개를 한 번에 GPU에 보내고 끝날 때까지 기다린다
        mx.eval(*[x @ w.T for w in ws])

    for _ in range(5):  # 커널 준비(컴파일) 몫을 빼려고 먼저 몇 번 실행
        run()
    samples = []
    for _ in range(TRIALS):
        t0 = time.perf_counter()
        run()
        samples.append((time.perf_counter() - t0) / LAYERS)
    return statistics.median(samples)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out")
    args = ap.parse_args()
    lines = ["k,n,m,us,ratio_to_m1,weight_gbps"]
    print(f"mlx {mx.__version__}, {platform.platform()}, device {mx.default_device()}")
    for k, n in SHAPES:
        base = None
        for m in ROWS:
            t = time_one(m, k, n)
            base = base or t
            gbps = k * n * 2 / t / 1e9  # 가중치 bf16 2바이트를 한 번 읽는다고 칠 때
            line = f"{k},{n},{m},{t * 1e6:.1f},{t / base:.2f},{gbps:.0f}"
            lines.append(line)
            print(line)
    if args.out:
        with open(args.out, "w") as f:
            f.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
