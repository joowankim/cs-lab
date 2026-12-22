"""같은 행렬 곱 197개를 데이터 의존성(data dependency)만 바꿔 가며 잰다.

모델 밖에서 따로 잰 선형 층 합(2행 13.6ms)이 순전파 안의 선형 층(18.2ms)보다 작은 까닭을 확인한다.
가설: 따로 잴 때는 곱끼리 의존성이 없어 GPU가 겹쳐 실행하고, 순전파 안에서는 앞 결과를 기다린다.

세 꼴 모두 행렬 곱 197개와 작은 덧셈 197개로 커널 수가 같고, 덧셈에 넣는 값의 출처만 다르다.
  independent  덧셈에 미리 만든 상수를 넣는다. 곱끼리 의존성 없음
  model        층 구조대로: q·k·v는 서로 독립, o는 q·k·v 뒤, gate·up은 o 뒤, down은 gate·up 뒤
  chain        곱마다 바로 앞 곱의 결과를 넣는다. 전부 한 줄로 이어짐

실행: ~/.venv-vllm-metal/bin/python python/dependency_bench.py --out results/파일.csv
"""

import argparse
import platform
import random
import statistics
import time

import mlx.core as mx

HIDDEN, LAYERS, VOCAB = 1024, 28, 151936
# 이름: (입력 열 K, 출력 열 N)
SHAPES = {
    "q": (1024, 2048),
    "k": (1024, 1024),
    "v": (1024, 1024),
    "o": (2048, 1024),
    "gate": (1024, 3072),
    "up": (1024, 3072),
    "down": (3072, 1024),
}
MODES = ["independent", "model", "chain"]
ROWS = [1, 2, 4]
TRIALS = 30


def make_weight(k, n):
    # 이어 붙여도 값이 커지지 않게 작은 난수를 쓴다
    return (mx.random.normal((n, k)) * 1e-3).astype(mx.bfloat16)


def build(mode, xs, const, layers, head):
    """행렬 곱 197개의 결과 목록(아직 계산 전)을 돌려준다."""
    outs = []
    first = lambda y: y[:, :1]
    prev = const

    def mul(w, k, deps):
        x = xs[k]
        for d in deps:
            x = x + d
        y = x @ w.T
        outs.append(y)
        return first(y)

    for ws in layers:
        if mode == "model":
            x_in = xs[1024] + prev
            q, k_, v = (x_in @ ws[name].T for name in ("q", "k", "v"))
            outs.extend([q, k_, v])
            o = mul(ws["o"], 2048, [first(q), first(k_), first(v)])
            x_mlp = xs[1024] + o
            gate, up = (x_mlp @ ws[name].T for name in ("gate", "up"))
            outs.extend([gate, up])
            prev = mul(ws["down"], 3072, [first(gate), first(up)])
        else:
            for name, w in ws.items():
                y = mul(w, SHAPES[name][0], [prev])
                prev = y if mode == "chain" else const
    mul(head, HIDDEN, [prev])
    return outs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out")
    ap.add_argument("--layers", type=int, default=LAYERS)
    ap.add_argument("--vocab", type=int, default=VOCAB)
    args = ap.parse_args()
    print(f"mlx {mx.__version__}, {platform.platform()}, device {mx.default_device()}")
    layers = [
        {name: make_weight(k, n) for name, (k, n) in SHAPES.items()}
        for _ in range(args.layers)
    ]
    head = make_weight(HIDDEN, args.vocab)
    mx.eval(layers, head)

    inputs = {}
    for m in ROWS:
        xs = {k: mx.random.normal((m, k)).astype(mx.bfloat16) for k in (1024, 2048, 3072)}
        const = mx.random.normal((m, 1)).astype(mx.bfloat16)
        mx.eval(xs, const)
        inputs[m] = (xs, const)

    cases = [(mode, m) for mode in MODES for m in ROWS]
    samples = {c: [] for c in cases}
    for trial in range(-3, TRIALS):  # 앞의 3번은 커널 준비 몫이라 버린다
        random.shuffle(cases)
        for mode, m in cases:
            t0 = time.perf_counter()
            mx.eval(build(mode, *inputs[m], layers, head))
            if trial >= 0:
                samples[(mode, m)].append((time.perf_counter() - t0) * 1e3)

    lines = ["mode,m,median_ms,q1_ms,q3_ms"]
    for mode in MODES:
        for m in ROWS:
            q1, med, q3 = statistics.quantiles(samples[(mode, m)], n=4)
            lines.append(f"{mode},{m},{med:.2f},{q1:.2f},{q3:.2f}")
    print("\n".join(lines))
    if args.out:
        with open(args.out, "w") as f:
            f.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
