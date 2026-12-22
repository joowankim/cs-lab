"""serve_bench.py를 점검하는 가짜 OpenAI 호환 서버. 실험 값이 아니다.

스텝 시간 = max(읽기 6ms, 묶음 크기 × 0.2ms)인 배치 처리를 흉내 낸다.
"""
import asyncio
import json
import sys

from aiohttp import web

active = set()
made = 0  # 만든 토큰 수의 합, /metrics로 보인다


async def metrics(request):
    return web.Response(
        text=f'vllm:num_requests_running{{m="x"}} {len(active)}\nvllm:generation_tokens_total{{m="x"}} {made}\n'
    )


async def chat(request):
    global made
    body = await request.json()
    n = body.get("max_tokens", 16)
    resp = web.StreamResponse(headers={"Content-Type": "text/event-stream"})
    await resp.prepare(request)
    me = object()
    active.add(me)
    try:
        await asyncio.sleep(0.02)  # prefill 흉내
        cont = (body.get("stream_options") or {}).get("continuous_usage_stats")
        i = 0
        while i < n:
            last = i
            await asyncio.sleep(max(0.006, len(active) * 0.0002))
            i += 1
            if i % 10 == 0 and i < n:  # 가끔 토큰 둘을 한 조각에 묶어 보낸다(실제 서버에서 본 일)
                await asyncio.sleep(max(0.006, len(active) * 0.0002))
                i += 1
            made += i - last
            chunk = {"choices": [{"delta": {"content": "가"}, "index": 0}]}
            if cont:
                chunk["usage"] = {"prompt_tokens": 20, "completion_tokens": i}
            await resp.write(f"data: {json.dumps(chunk)}\n\n".encode())
        usage = {"choices": [], "usage": {"prompt_tokens": 20, "completion_tokens": n}}
        await resp.write(f"data: {json.dumps(usage)}\n\ndata: [DONE]\n\n".encode())
    finally:
        active.discard(me)
    return resp


app = web.Application()
app.router.add_get("/metrics", metrics)
app.router.add_post("/v1/chat/completions", chat)
web.run_app(app, port=int(sys.argv[1]) if len(sys.argv) > 1 else 8765, print=None)
