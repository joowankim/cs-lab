"""브라우저와 vLLM 사이에 서는 API 서버. 같은 일을 두 방식으로 한다.

  /pass   받은 조각을 그 자리에서 넘긴다. 클라이언트가 끊으면 응답 생성기가 취소되고, 위쪽(vLLM) 연결도 닫힌다.
  /queue  백그라운드 태스크가 vLLM의 답을 끝까지 받아 큐에 넣고(예: 답 전체를 저장하려고), 응답은 큐에서 꺼내 보낸다.
          클라이언트가 끊어도 백그라운드 태스크는 계속 돈다.

실행: python relay_server.py --port 8100 --upstream http://127.0.0.1:8000
"""

import argparse
import asyncio
from contextlib import asynccontextmanager

import httpx
import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import StreamingResponse

ap = argparse.ArgumentParser()
ap.add_argument("--port", type=int, default=8100)
ap.add_argument("--upstream", default="http://127.0.0.1:8000")
args = ap.parse_args()

tasks = set()  # 백그라운드 태스크가 도중에 수거되지 않게 붙잡아 둔다


@asynccontextmanager
async def lifespan(app):
    async with httpx.AsyncClient(timeout=None) as client:
        app.state.client = client
        yield


app = FastAPI(lifespan=lifespan)


def upstream(client, body):
    return client.stream("POST", f"{args.upstream}/v1/chat/completions", json=body)


@app.post("/pass")
async def pass_through(request: Request):
    body = await request.json()

    async def relay():
        async with upstream(request.app.state.client, body) as r:
            async for chunk in r.aiter_raw():
                yield chunk

    return StreamingResponse(relay(), media_type="text/event-stream")


@app.post("/queue")
async def through_queue(request: Request):
    body = await request.json()
    q = asyncio.Queue()

    async def read_all():
        try:
            async with upstream(request.app.state.client, body) as r:
                async for chunk in r.aiter_raw():
                    q.put_nowait(chunk)
        finally:
            q.put_nowait(None)

    task = asyncio.create_task(read_all())
    tasks.add(task)
    task.add_done_callback(tasks.discard)

    async def relay():
        while (chunk := await q.get()) is not None:
            yield chunk

    return StreamingResponse(relay(), media_type="text/event-stream")


uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")
