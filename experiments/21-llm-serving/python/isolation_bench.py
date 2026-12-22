"""따로 잰 행렬 곱 197개가 12-11에는 13.6ms, 12-22 dependency_bench의 independent에서는 19.6ms인 까닭을 가른다.

두 측정의 다른 점을 하나씩만 바꾼다. 어느 꼴에도 곱끼리의 데이터 의존성은 없다.
  base         12-11 그대로: 모양별 순서(q 28개, k 28개, …), 입력 하나를 함께 씀, 가중치 표준편차 1
  layer_order  base에서 순서만 층별(q, k, v, o, gate, up, down을 28번)로
  small_w      base에서 가중치만 1e-3배
  own_inputs   base에서 곱마다 따로 만든 입력(미리 계산해 둠)
  side_adds    base에 곱과 상관없는 작은 덧셈 197개를 끼움
  add_inputs   base에서 곱마다 입력에 상수를 더해 넣음(덧셈 뒤에 곱)
  dep_indep    dependency_bench의 independent와 같음(층별 순서 + 작은 가중치 + add_inputs)

실행: ~/.venv-vllm-metal/bin/python python/isolation_bench.py --out results/파일.csv
"""

import argparse
import platform
import random
import statistics
import time

import mlx.core as mx

HIDDEN, LAYERS, VOCAB = 1024, 28, 151936
SHAPES = {
    "q": (1024, 2048),
    "k": (1024, 1024),
    "v": (1024, 1024),
    "o": (2048, 1024),
    "gate": (1024, 3072),
    "up": (1024, 3072),
    "down": (3072, 1024),
}
MODES = ["base", "layer_order", "small_w", "own_inputs", "side_adds", "add_inputs", "dep_indep"]
ROWS = [1, 2]
TRIALS = 20


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out")
    ap.add_argument("--layers", type=int, default=LAYERS)
    ap.add_argument("--vocab", type=int, default=VOCAB)
    args = ap.parse_args()
    print(f"mlx {mx.__version__}, {platform.platform()}, device {mx.default_device()}")

    def weights(scale):
        def one(k, n):
            return (mx.random.normal((n, k)) * scale).astype(mx.bfloat16)

        by_shape = [(k, one(k, n)) for k, n in SHAPES.values() for _ in range(args.layers)]
        by_shape.append((HIDDEN, one(HIDDEN, args.vocab)))
        mx.eval([w for _, w in by_shape])
        # 같은 가중치를 층별 순서로 다시 늘어놓은 목록
        by_layer = [by_shape[s * args.layers + i] for i in range(args.layers) for s in range(len(SHAPES))]
        return by_shape, by_layer + by_shape[-1:]

    big, big_layer = weights(1.0)
    small, small_layer = weights(1e-3)

    inputs = {}
    for m in ROWS:
        xs = {k: mx.random.normal((m, k)).astype(mx.bfloat16) for k in (1024, 2048, 3072)}
        const = mx.random.normal((m, 1)).astype(mx.bfloat16)
        mx.eval(xs, const)
        own = [xs[k] + const for k, _ in big]
        mx.eval(own)
        inputs[m] = (xs, const, own)

    def build(mode, m):
        xs, c, own = inputs[m]
        if mode == "layer_order":
            return [xs[k] @ w.T for k, w in big_layer]
        if mode == "small_w":
            return [xs[k] @ w.T for k, w in small]
        if mode == "own_inputs":
            return [x @ w.T for x, (_, w) in zip(own, big)]
        if mode == "side_adds":
            return [y for k, w in big for y in (xs[k] + c, xs[k] @ w.T)]
        if mode == "add_inputs":
            return [(xs[k] + c) @ w.T for k, w in big]
        if mode == "dep_indep":
            return [(xs[k] + c) @ w.T for k, w in small_layer]
        return [xs[k] @ w.T for k, w in big]

    cases = [(mode, m) for mode in MODES for m in ROWS]
    samples = {c: [] for c in cases}
    for trial in range(-3, TRIALS):  # 앞의 3번은 커널 준비 몫이라 버린다
        random.shuffle(cases)
        for mode, m in cases:
            t0 = time.perf_counter()
            mx.eval(build(mode, m))
            if trial >= 0:
                samples[(mode, m)].append((time.perf_counter() - t0) * 1e3)
    # 12-11처럼 한 꼴만 잇달아 잰 값도 남긴다
    for m in ROWS:
        ts = []
        for trial in range(-3, TRIALS):
            t0 = time.perf_counter()
            mx.eval(build("base", m))
            if trial >= 0:
                ts.append((time.perf_counter() - t0) * 1e3)
        samples[("base_repeat", m)] = ts

    lines = ["mode,m,median_ms,q1_ms,q3_ms"]
    for (mode, m), ts in sorted(samples.items(), key=lambda t: ((MODES + ["base_repeat"]).index(t[0][0]), t[0][1])):
        q1, med, q3 = statistics.quantiles(ts, n=4)
        lines.append(f"{mode},{m},{med:.2f},{q1:.2f},{q3:.2f}")
    print("\n".join(lines))
    if args.out:
        with open(args.out, "w") as f:
            f.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
