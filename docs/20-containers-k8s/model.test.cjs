'use strict';
// 컨테이너 관계도의 점검. 이 폴더에서 node --test model.test.cjs 로 돌린다(Node.js 18 이상, 따로 설치할 것 없음).
// 1. 장면 1의 여덟 구성마다 끝 단계의 종료 코드·로그가 원자료(본 측정 run 1~3)와 같고, 걸린 시간대가 맞다.
// 2. 장면 1에서 셸이 PID 1인 구성은 python이 그 자식이다(원자료의 docker top과 같은 모양).
// 3. 장면 2의 줄마다 CACHED 여부가 원자료의 빌드 출력과 같다.
// 4. 장면 3의 메모리 구성은 60MiB를 잡은 뒤 137로 끝나고, CPU 구성의 벽시계 셈이 원자료 범위와 어긋나지 않는다.
// 5. 장면 4의 종료 구성은 유예 시간 뒤 137로 끝나고, readiness는 재시작 0, liveness는 재시작 1이다.
// 6. "실험에서 잰 값" 칸의 숫자가 원자료에서 다시 계산한 값과 같다.
// 7. 앞 단계의 그림이 뒤 단계의 변경에 영향받지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const M = require('./model.js');
const C = require('./content.js');

const RES = path.join(__dirname, '..', '..', 'experiments', '20-containers-k8s', 'results');
const text = (f) => fs.readFileSync(path.join(RES, f), 'utf8');
const jsonl = (f) => text(f).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const STOP_FILES = {
  shell: ['2026-12-08T193132-python-stop.jsonl', 'shell'],
  exec: ['2026-12-08T193132-python-stop.jsonl', 'exec'],
  shellInit: ['2026-12-08T200635-python-stop-init.jsonl', 'shell-init'],
  execInit: ['2026-12-08T201624-python-stop-exec-init.jsonl', 'exec-init'],
  script: ['2026-12-08T202222-python-stop-script.jsonl', 'script'],
  scriptExec: ['2026-12-08T203744-python-stop-script-exec.jsonl', 'script-exec'],
  shc: ['2026-12-08T204036-python-stop-shc.jsonl', 'shc'],
  shcExec: ['2026-12-08T205047-python-stop-shc-exec.jsonl', 'shc-exec'],
};
const stopRuns = (k) => jsonl(STOP_FILES[k][0]).filter((r) => r.variant === STOP_FILES[k][1] && r.run > 0);
const last = (sim) => sim.steps[sim.steps.length - 1];
const tally = (st) => Object.fromEntries(st.tally);
const measured = (scene) => C.SCENES[scene].measured.join('\n');
const range = (xs, d = 2) => `${Math.min(...xs).toFixed(d)}~${Math.max(...xs).toFixed(d)}`;

test('장면 1: 끝 단계의 종료 코드·로그·걸린 시간대가 원자료와 같다', () => {
  for (const k of Object.keys(STOP_FILES)) {
    const runs = stopRuns(k);
    assert.ok(runs.length >= 3, k);
    const t = tally(last(M.simulate('stop', { case: k })));
    for (const r of runs) {
      assert.equal(r.check.exit_code, t['종료 코드'], k);
      assert.equal(r.check.log_shutting_down, t['shutting down 로그'] === '있음', k);
      if (t['걸린 시간'] === '약 10초') assert.ok(r.wall_s > 10 && r.wall_s < 10.5, `${k} ${r.wall_s}`);
      else assert.ok(r.wall_s < 1 || r.params.inflight === 1, `${k} ${r.wall_s}`);
    }
  }
});

test('장면 1: 셸이 PID 1인 구성은 python이 그 자식이다', () => {
  for (const k of ['shell', 'script', 'shc']) {
    const top = stopRuns(k)[0].top;
    assert.equal(top.length, 2, k);
    const [p1, p2] = top.map((l) => l.trim().split(/\s+/));
    assert.equal(p2[1], p1[0], k);
    assert.match(top[1], /python app\.py/);
    const rows = M.simulate('stop', { case: k }).steps[0].tables[0].rows.map((r) => r.vals);
    assert.equal(rows[0].pid, 1);
    assert.match(rows[0].cmd, /sh/);
    assert.equal(rows[1].ppid, 1);
  }
  for (const k of ['exec', 'scriptExec', 'shcExec']) {
    const top = stopRuns(k)[0].top;
    assert.equal(top.length, 1, k);
    assert.equal(M.simulate('stop', { case: k }).steps[0].tables[0].rows[0].vals.cmd, 'python app.py');
  }
});

test('장면 2: 줄마다 CACHED 여부가 원자료의 빌드 출력과 같다', () => {
  // BuildKit 출력에서 CACHED는 그 단계 머리줄 뒤에 붙는다. "CACHED [k/n]"의 CACHED는 k-1번 줄의 것이다.
  const cachedSteps = (l) => {
    const set = new Set([...l.matchAll(/CACHED\s+\[(\d+)\/\d+\]/g)].map((m) => Number(m[1]) - 1));
    const tail = l.trim().match(/\[(\d+)\/\d+\][^[]*CACHED$/);
    if (tail) set.add(Number(tail[1]));
    return set;
  };
  const line = (f, prefix) => text(f).split('\n').find((l) => l.startsWith(prefix));
  const cases = [
    ['badApp', '2026-12-08T205509-cache.txt', 'bad edited', 4],
    ['goodApp', '2026-12-08T205509-cache.txt', 'good edited', 5],
    ['goodReq', '2026-12-08T205918-cache-reqedit.txt', 'good reqedit', 5],
    ['fourReadme', '2026-12-09T195029-cache-readme.txt', 'four readme', 6],
  ];
  for (const [k, f, prefix, n] of cases) {
    const got = cachedSteps(line(f, prefix));
    const rows = last(M.simulate('cache', { case: k })).tables[0].rows.map((r) => r.vals.result);
    assert.equal(rows.length, n, k);
    for (let step = 2; step <= n; step++) assert.equal(rows[step - 1] === 'CACHED', got.has(step), `${k} ${step}`);
  }
});

test('장면 3: 메모리는 60MiB 뒤 137, CPU 셈은 원자료 범위와 어긋나지 않는다', () => {
  const mem = text('2026-12-09T201550-docker-memhog.txt');
  assert.match(mem, /60 MiB 잡음\nstatus=exited oom=true exit=137/);
  assert.match(mem, /t=45s .*restarts=6/);
  const sim = M.simulate('limits', { case: 'mem64' });
  const peak = Math.max(...sim.steps.map((s) => Number(tally(s)['잡은 메모리'].replace('MiB', ''))));
  assert.equal(peak, 60);
  assert.equal(tally(last(sim))['종료 코드'], 137);
  const cpu = text('2026-12-09T201859-docker-cpu.txt');
  const walls = (c) => [...cpu.matchAll(new RegExp(`cpus=${c} run=\\d wall_s=([\\d.]+) cpu_s=([\\d.]+)`, 'g'))].map((m) => [Number(m[1]), Number(m[2])]);
  for (const [c, k] of [['0.2', 0.2], ['0.5', 0.5]]) {
    const ws = walls(c);
    const ratio = ws.map(([w, u]) => w / u);
    const model = M.cpuSim(k).wall / M.WORK;
    for (const x of ratio) assert.ok(Math.abs(x - model) / model < 0.25, `${c} ${x} ${model}`);
  }
});

test('장면 4: 종료는 유예 시간 뒤 137, readiness는 재시작 0, liveness는 재시작 1', () => {
  const term = text('2026-12-09T204306-k8s-termination.txt');
  assert.match(term, /exitCode 137/);
  assert.match(term, /SIGTERM 받음, 무시/);
  for (const [k, g] of [['termNone', 30], ['termIgnore', 30], ['termGrace5', 5]]) {
    const t = tally(last(M.simulate('probe', { case: k })));
    assert.equal(t['종료 코드'], 137);
    assert.equal(t['지난 시간'], `${g}초`);
  }
  const ready = text('2026-12-09T203339-k8s-readiness.txt');
  assert.match(ready, /ready=false Running restarts=0/);
  const live = text('2026-12-09T203820-k8s-liveness.txt');
  assert.match(live, /restarts=1/);
  const steps = (k) => M.simulate('probe', { case: k }).steps.map(tally);
  assert.ok(steps('ready').every((t) => t['web-b 재시작'] === 0));
  assert.equal(tally(last(M.simulate('probe', { case: 'live' })))['web-b 재시작'], 1);
});

test('"실험에서 잰 값" 칸의 숫자가 원자료에서 다시 계산한 값과 같다', () => {
  // 10초 구성은 요청 있음·없음을 합친 범위 하나, 빠른 구성은 "요청 없음 / 3초 요청" 두 범위다.
  const r2 = (x) => Math.round(x * 100 + 1e-9) / 100;
  const fmt = (xs) => `${r2(Math.min(...xs)).toFixed(2)}~${r2(Math.max(...xs)).toFixed(2)}`;
  for (const k of Object.keys(STOP_FILES)) {
    const runs = stopRuns(k);
    const slow = runs[0].wall_s > 5;
    const want = slow ? fmt(runs.map((r) => r.wall_s)) : k === 'shellInit' ? fmt(runs.map((r) => r.wall_s)) : `${fmt(runs.filter((r) => r.params.inflight === 0).map((r) => r.wall_s))}초 / ${k === 'exec' ? '3초 요청 ' : ''}${fmt(runs.filter((r) => r.params.inflight === 1).map((r) => r.wall_s))}`;
    assert.ok(measured('stop').includes(want), `${k} ${want}`);
  }
  const cpu = text('2026-12-09T201859-docker-cpu.txt');
  const ws = [...cpu.matchAll(/cpus=0\.2 run=\d wall_s=([\d.]+)/g)].map((m) => Number(m[1]));
  assert.ok(measured('limits').includes(range(ws)));
  const term = text('2026-12-09T204306-k8s-termination.txt');
  for (const v of ['31.1', '31.0', '5.9']) { assert.ok(term.includes(`real ${v}초`)); assert.ok(measured('probe').includes(`${v}초`)); }
  const cache = text('2026-12-08T205509-cache.txt');
  for (const v of ['9.51', '0.22', '8.43', '9.57', '0.31', '0.26']) { assert.ok(cache.includes(`wall_s=${v}`)); assert.ok(measured('cache').includes(`${v}초`)); }
});

test('앞 단계의 그림이 뒤 단계의 변경에 영향받지 않는다', () => {
  const sim = M.simulate('stop', { case: 'shell' });
  assert.equal(sim.steps[0].tables[0].rows[0].vals.state, '실행');
  assert.equal(last(sim).tables[0].rows[0].vals.state, '끝남');
  const cpu = M.simulate('limits', { case: 'cpu02' });
  assert.equal(tally(cpu.steps[0])['CPU 시간'], '0ms');
});
