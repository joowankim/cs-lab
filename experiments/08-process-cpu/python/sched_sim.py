# 묶음 ④: CPU 하나의 스케줄링 시뮬레이터. 시간 단위는 ms.
# fcfs_hand, sjf_hand는 사람이 쓴 것(2026-11-24, 모든 일이 0ms에 도착할 때).
# simulate()는 에이전트가 쓴 일반판: 도착 시각, 비선점 FCFS·SJF, SJF+aging, RR(타임 슬라이스, 전환 비용).
# 사용: python sched_sim.py  → 장면마다 JSON 한 줄을 표준 출력에 쓴다.
import json, sys
from collections import deque


def fcfs_hand(jobs):
    t = 0
    waits = {}
    for name, arrive, burst in sorted(jobs, key=lambda j: j[1]):
        waits[name] = t
        t += burst
    return waits


def sjf_hand(jobs):
    t = 0
    waits = {}
    for name, arrive, burst in sorted(jobs, key=lambda j: j[2]):
        waits[name] = t
        t += burst
    return waits


def simulate(jobs, policy, quantum=None, switch_cost=0.0, aging=0.0):
    """jobs: [(이름, 도착, 실행 시간)]. 대기 시간 = 끝난 시각 - 도착 - 실행 시간."""
    jobs = sorted(jobs, key=lambda j: (j[1], j[0]))
    left = {n: b for n, a, b in jobs}
    arrive = {n: a for n, a, b in jobs}
    burst = {n: b for n, a, b in jobs}
    done, first_run = {}, {}
    ready = deque()
    i, t, switches, last = 0, 0.0, 0, None

    def admit(upto):
        nonlocal i
        while i < len(jobs) and jobs[i][1] <= upto:
            ready.append(jobs[i][0]); i += 1

    while len(done) < len(jobs):
        admit(t)
        if not ready:
            t = jobs[i][1]; continue
        if policy == "fcfs" or policy == "rr":
            name = ready.popleft()
        elif policy == "sjf":
            # 남은 실행 시간이 짧은 일 먼저. aging > 0이면 기다린 시간만큼 앞당긴다.
            name = min(ready, key=lambda n: (left[n] - aging * (t - arrive[n]), arrive[n]))
            ready.remove(name)
        if last is not None and last != name:
            t += switch_cost; switches += 1
        first_run.setdefault(name, t)
        run = left[name] if policy != "rr" else min(quantum, left[name])
        t += run; left[name] -= run; last = name
        admit(t)
        if left[name] > 0:
            ready.append(name)
        else:
            done[name] = t
    waits = {n: round(done[n] - arrive[n] - burst[n], 3) for n in done}
    resp = {n: round(first_run[n] - arrive[n], 3) for n in done}
    return waits, resp, switches, t


def row(scene, jobs, policy, **kw):
    waits, resp, sw, end = simulate(jobs, policy, **kw)
    short = [w for n, w in waits.items() if n != "A"]
    print(json.dumps({
        "lang": "python", "runtime": sys.version.split()[0], "task": "sched-sim", "scene": scene,
        "model": policy, "params": kw, "size": len(jobs),
        "avg_wait": round(sum(waits.values()) / len(waits), 3),
        "wait_A": waits.get("A"), "max_wait_short": max(short) if short else None,
        "avg_response": round(sum(resp.values()) / len(resp), 3),
        "switches": sw, "end": round(end, 3),
    }, ensure_ascii=False), flush=True)


# 장면 1: 0ms에 A 100, B 5, C 5 (convoy)
S1 = [("A", 0, 100), ("B", 0, 5), ("C", 0, 5)]
assert fcfs_hand(S1) == {"A": 0, "B": 100, "C": 105}
assert sjf_hand(S1) == {"B": 0, "C": 5, "A": 10}
row("1-convoy", S1, "fcfs")
row("1-convoy", S1, "sjf")
for q in (1, 5, 20, 100):
    row("1-convoy", S1, "rr", quantum=q, switch_cost=0.1)

# 장면 2: 기아. A 100이 1ms에 오고, 5ms 일이 0ms부터 5ms마다 100개 계속 온다.
S2 = [("A", 1, 100)] + [(f"s{k:03d}", 5 * k, 5) for k in range(100)]
row("2-starvation", S2, "fcfs")
row("2-starvation", S2, "sjf")
row("2-starvation", S2, "sjf", aging=0.5)
row("2-starvation", S2, "rr", quantum=5, switch_cost=0.1)
