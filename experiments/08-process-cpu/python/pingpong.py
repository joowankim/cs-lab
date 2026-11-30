# 묶음 ③: 파이프 두 개로 1바이트를 주고받아 왕복 시간을 잰다.
# 사용: python pingpong.py MODE N RUN   MODE = self | pair
#   self: 한 프로세스가 자기 파이프에 쓰고 바로 읽는다(시스템 콜만, 스위칭 없음).
#   pair: 부모와 자식이 서로 기다리며 주고받는다(왕복마다 상대가 깨어나야 함).
# CPU 고정은 바깥에서 taskset으로 한다. 결과 JSON 한 줄을 표준 출력에 쓴다.
import json, os, platform, sys, time

mode, n, run = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])

def ctxt(pid="self"):
    v = nv = 0
    with open(f"/proc/{pid}/status") as f:
        for line in f:
            if line.startswith("voluntary_ctxt_switches"):
                v = int(line.split()[1])
            elif line.startswith("nonvoluntary_ctxt_switches"):
                nv = int(line.split()[1])
    return v, nv

ok = True
if mode == "self":
    r, w = os.pipe()
    c0 = ctxt()
    t0 = time.perf_counter()
    for _ in range(n):
        os.write(w, b"x")
        ok &= os.read(r, 1) == b"x"
    t1 = time.perf_counter()
    c1 = ctxt()
    child = (0, 0)
else:
    a_r, a_w = os.pipe()   # 부모 → 자식
    b_r, b_w = os.pipe()   # 자식 → 부모
    go_r, go_w = os.pipe() # 자식의 스위칭 수를 부모에게 넘김
    pid = os.fork()
    if pid == 0:
        c0 = ctxt()
        for _ in range(n):
            os.read(a_r, 1)
            os.write(b_w, b"y")
        c1 = ctxt()
        os.write(go_w, json.dumps([c1[0] - c0[0], c1[1] - c0[1]]).encode())
        os._exit(0)
    os.write(a_w, b"x"); os.read(b_r, 1)   # 자식이 준비됐는지 한 번 확인(측정 밖)
    n -= 1
    c0 = ctxt()
    t0 = time.perf_counter()
    for _ in range(n):
        os.write(a_w, b"x")
        ok &= os.read(b_r, 1) == b"y"
    t1 = time.perf_counter()
    c1 = ctxt()
    child = tuple(json.loads(os.read(go_r, 100)))
    os.waitpid(pid, 0)

wall = t1 - t0
print(json.dumps({
    "lang": "python", "runtime": sys.version.split()[0], "variant": platform.release(),
    "model": mode, "workers": 1 if mode == "self" else 2, "task": "pingpong", "size": n,
    "params": {"cpus": sorted(os.sched_getaffinity(0))}, "run": run,
    "wall_s": round(wall, 6), "us_per_roundtrip": round(wall / n * 1e6, 3),
    "parent_vol_cs": c1[0] - c0[0], "parent_invol_cs": c1[1] - c0[1],
    "child_vol_cs": child[0], "child_invol_cs": child[1],
    "check": bool(ok),
}), flush=True)
