"""모델 한 스텝(서버 없이, mlx_lm)에서 계산을 하나씩 빼 가며 시간을 재서, 부분마다 몫을 나눈다.

빼는 순서(앞에서 뺀 것은 계속 빠진 채로):
  full        모델 그대로
  -linear     선형 층(출력 층 포함)을 입력의 첫 열을 넓힌 값으로 바꿈(행렬 곱 없음, 입력에는 계속 의존)
  -attn       어텐션(scaled_dot_product_attention)을 쿼리를 그대로 돌려주는 것으로 바꿈
  -rope       RoPE를 입력 그대로 돌려주는 것으로 바꿈
  -norm       층 정규화(RMSNorm)를 입력 그대로 돌려주는 것으로 바꿈
  -swiglu     MLP의 활성화(swiglu)를 첫 입력 그대로 돌려주는 것으로 바꿈
남는 것: 임베딩, 잔차 더하기, 모양 바꾸기, KV 캐시 쓰기, 파이썬과 GPU 명령 보내기.
두 줄의 차이가 뺀 부분의 몫이다. 스텝마다 로짓과 KV 캐시를 함께 계산해 끝낸다.

실행: ~/.venv-vllm-metal/bin/python python/ablation_bench.py --out results/파일.csv
"""

import argparse
import platform
import statistics
import sys
import time

import mlx.core as mx
import mlx.nn as nn
from mlx_lm import load
from mlx_lm.models.cache import make_prompt_cache

MODEL = "Qwen/Qwen3-0.6B"
BATCHES = [1, 2, 4, 8]
PROMPT_LEN = 46
STEPS = 40
SKIP = 5


def widen(x, n):
    return mx.broadcast_to(x[..., :1], (*x.shape[:-1], n))


def patch_linear(model):
    orig = (nn.Linear.__call__, nn.Embedding.as_linear)
    nn.Linear.__call__ = lambda self, x: widen(x, self.weight.shape[0])
    nn.Embedding.as_linear = lambda self, x: widen(x, self.weight.shape[0])

    def undo():
        nn.Linear.__call__, nn.Embedding.as_linear = orig

    return undo


def patch_module_attr(name, fn):
    """mlx_lm 모듈들이 가져다 쓰는 이름 name을 모두 fn으로 바꾼다."""
    saved = []
    for mod in list(sys.modules.values()):
        if mod and mod.__name__.startswith("mlx_lm") and hasattr(mod, name):
            saved.append((mod, getattr(mod, name)))
            setattr(mod, name, fn)

    def undo():
        for mod, v in saved:
            setattr(mod, name, v)

    return undo, len(saved)


def patch_attn(model):
    undo, n = patch_module_attr(
        "scaled_dot_product_attention", lambda q, k, v, *a, **kw: q
    )
    print(f"  attn: {n}곳 바꿈")
    return undo


def patch_rope(model):
    attn = model.layers[0].self_attn
    cls = type(attn.rope)
    orig = cls.__call__
    cls.__call__ = lambda self, x, *a, **kw: x
    print(f"  rope: {cls.__name__} 바꿈")

    def undo():
        cls.__call__ = orig

    return undo


def patch_norm(model):
    orig = nn.RMSNorm.__call__
    nn.RMSNorm.__call__ = lambda self, x: x

    def undo():
        nn.RMSNorm.__call__ = orig

    return undo


def patch_swiglu(model):
    undo, n = patch_module_attr("swiglu", lambda a, b: a)
    print(f"  swiglu: {n}곳 바꿈")
    return undo


STAGES = [
    ("full", None),
    ("-linear", patch_linear),
    ("-attn", patch_attn),
    ("-rope", patch_rope),
    ("-norm", patch_norm),
    ("-swiglu", patch_swiglu),
]


def step_time(model, b):
    cache = make_prompt_cache(model)
    prompt = mx.random.randint(0, 1000, (b, PROMPT_LEN))
    mx.eval(model(prompt, cache=cache), [c.state for c in cache])
    tok = mx.zeros((b, 1), dtype=mx.int32)
    times = []
    for _ in range(STEPS):
        t0 = time.perf_counter()
        logits = model(tok, cache=cache)
        mx.eval(logits, [c.state for c in cache])
        times.append(time.perf_counter() - t0)
    return statistics.median(times[SKIP:]) * 1e3


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out")
    args = ap.parse_args()
    print(f"mlx {mx.__version__}, {platform.platform()}, device {mx.default_device()}")
    model, _ = load(MODEL)
    rows = {}
    undos = []
    for name, patch in STAGES:
        if patch:
            undos.append(patch(model))
        for b in BATCHES + BATCHES[::-1]:
            rows.setdefault((name, b), []).append(step_time(model, b))
    for u in reversed(undos):
        u()
    lines = ["stage," + ",".join(f"b{b}_ms" for b in BATCHES)]
    for name, _ in STAGES:
        line = name + "," + ",".join(
            f"{statistics.median(rows[(name, b)]):.2f}" for b in BATCHES
        )
        lines.append(line)
        print(line)
    if args.out:
        with open(args.out, "w") as f:
            f.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
