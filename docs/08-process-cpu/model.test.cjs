'use strict';
// CPU 관계도의 점검. 이 폴더에서 node --test model.test.cjs 로 돌린다(Node.js 18 이상, 따로 설치할 것 없음).
// 1. 원자료의 모든 기록이 검증을 통과했다.
// 2. 장면 1의 PID·PPID·STAT이 묶음 ①의 ps 출력과 같다.
// 3. 장면 2의 시스템 콜·스위칭 수가 pingpong.py의 규칙과 같다.
// 4. 장면 3의 결과가 sched_sim.py 원자료와 같다(장면 1의 여섯 방식, 장면 2의 네 방식).
// 5. 장면 4에서 CFS는 API 응답이 평소(31ms)에 가깝고 비선점은 배치가 끝날 때까지 기다린다.
// 6. "실험에서 잰 값" 칸의 숫자가 원자료에서 다시 계산한 값과 같다.
// 7. 앞 단계의 그림이 뒤 단계의 변경에 영향받지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const M = require('./model.js');
const C = require('./content.js');

const EXP = path.join(__dirname, '..', '..', 'experiments', '08-process-cpu');
const RES = path.join(EXP, 'results');
const text = (f) => fs.readFileSync(path.join(RES, f), 'utf8');
const jsonl = (f) => text(f).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const PING = jsonl('2026-11-24T211838-python-pingpong.jsonl');
const COPY = jsonl('2026-11-24T203815-python-copy.jsonl');
const SCHED = jsonl('2026-11-24T214128-python-sched-sim.jsonl');
const B1_INIT = text('2026-11-24T201748-bundle1-init.txt');
const B1_NOINIT = text('2026-11-24T201748-bundle1-noinit.txt');
const measured = (scene) => C.SCENES[scene].measured.join('\n');
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[(s.length - 1) / 2]; };
const lastTable = (sim, k = 0) => sim.steps[sim.steps.length - 1].tables[k].rows.map((r) => r.vals);

test('원자료는 모두 검증을 통과했다', () => {
  for (const r of PING) assert.equal(r.check, true);
  for (const r of COPY) assert.ok(r.check !== false);
  assert.equal(SCHED.length, 10);
});

test('장면 1: 좀비의 PID·PPID·STAT과 종료 상태가 원자료와 같다', () => {
  assert.match(B1_INIT, /parent=8 child=10/);
  assert.match(B1_INIT, /\n\s+10\s+8 Z\s+\[python\] <defunct>/);
  assert.match(B1_INIT, /reaped child=10 exitcode=3/);
  const sim = M.simulate('life', { case: 'zombie' });
  const z = sim.steps.find((s) => s.tables[0].rows.some((r) => r.vals.stat === 'Z')).tables[0].rows.find((r) => r.vals.stat === 'Z').vals;
  assert.deepEqual([z.pid, z.ppid, z.stat, z.cmd], [10, 8, 'Z', '[python] <defunct>']);
  assert.deepEqual(sim.steps[sim.steps.length - 1].tally.find((t) => t[0] === '종료 상태'), ['종료 상태', 3]);
});

test('장면 1: 고아의 PPID와 끝난 뒤의 모습이 판 A·B와 같다', () => {
  assert.match(B1_INIT, /child=13 ppid_before=12/);
  assert.match(B1_INIT, /child=13 ppid_after=1/);
  assert.match(B1_INIT, /-- after child exit\n\s+PID\s+PPID STAT CMD\n== 3 exec/);
  assert.match(B1_NOINIT, /child=13 ppid_before=7/);
  assert.match(B1_NOINIT, /\n\s+13\s+1 Z\s+\[python\] <defunct>/);
  const a = M.simulate('life', { case: 'orphanInit' });
  const aFirst = a.steps[1].tables[0].rows.find((r) => r.vals.pid === 13).vals;
  assert.equal(aFirst.ppid, 12);
  const aLast = a.steps[a.steps.length - 1].tables[0].rows.find((r) => r.vals.pid === 13);
  assert.equal(aLast.cls, 'dropped');
  const b = M.simulate('life', { case: 'orphanSleep' });
  assert.equal(b.steps[1].tables[0].rows.find((r) => r.vals.pid === 13).vals.ppid, 7);
  const bLast = lastTable(b).find((v) => v.pid === 13);
  assert.deepEqual([bLast.ppid, bLast.stat], [1, 'Z']);
  assert.equal(lastTable(b).find((v) => v.pid === 1).cmd, 'sleep infinity');
});

test('장면 1: exec 앞뒤 PID가 22로 같다', () => {
  assert.match(B1_INIT, /before exec pid=22\nafter exec pid=22/);
  const sim = M.simulate('life', { case: 'exec' });
  assert.deepEqual(sim.steps.map((s) => s.tables[0].rows.find((r) => r.vals.pid === 22).vals.pid), [22, 22]);
});

test('장면 2: 왕복 하나의 시스템 콜·스위칭 수가 pingpong.py 규칙과 같다', () => {
  const tally = (c) => Object.fromEntries(M.simulate('pingpong', { case: c }).steps.slice(-1)[0].tally);
  assert.deepEqual([tally('self')['시스템 콜'], tally('self')['스위칭']], [2, 0]);
  assert.deepEqual([tally('same')['시스템 콜'], tally('same')['스위칭']], [4, 2]);
  assert.equal(tally('two')['시스템 콜'], 4);
  // 원자료: pair는 프로세스마다 왕복 수만큼 스위칭(자발 + 비자발), self는 거의 0
  for (const r of PING.filter((x) => x.run > 0)) {
    const per = (r.parent_vol_cs + r.parent_invol_cs) / r.size;
    if (r.model === 'pair') assert.ok(per > 0.99 && per < 1.01, `${r.params.cpus} ${per}`);
    else assert.ok(per < 0.001);
  }
});

test('장면 2: 대기 중인 프로세스의 STAT은 S, 준비·실행은 R이다', () => {
  for (const s of M.simulate('pingpong', { case: 'same' }).steps) {
    for (const r of s.tables[0].rows) assert.equal(r.vals.stat, r.vals.state === '대기' ? 'S' : 'R');
  }
});

test('장면 3: sched_sim.py 원자료와 같다', () => {
  const key = { fcfs: ['fcfs', {}], sjf: ['sjf', {}], rr1: ['rr', { quantum: 1, switch_cost: 0.1 }], rr5: ['rr', { quantum: 5, switch_cost: 0.1 }], rr20: ['rr', { quantum: 20, switch_cost: 0.1 }], rr100: ['rr', { quantum: 100, switch_cost: 0.1 }] };
  for (const [c, [model, params]] of Object.entries(key)) {
    const raw = SCHED.find((r) => r.scene === '1-convoy' && r.model === model && JSON.stringify(r.params) === JSON.stringify(params));
    const sum = M.simulate('sched', { case: c }).summary;
    for (const k of ['avg_wait', 'wait_A', 'max_wait_short', 'avg_response', 'switches', 'end']) assert.equal(sum[k], raw[k], `${c} ${k}`);
  }
  const S2 = [['A', 1, 100]].concat(Array.from({ length: 100 }, (_, k) => [`s${String(k).padStart(3, '0')}`, 5 * k, 5]));
  for (const raw of SCHED.filter((r) => r.scene === '2-starvation')) {
    const sum = M.schedSummary(M.schedSim(S2, raw.model, raw.params));
    for (const k of ['avg_wait', 'wait_A', 'max_wait_short', 'avg_response', 'switches', 'end']) assert.equal(sum[k], raw[k], `${raw.model} ${JSON.stringify(raw.params)} ${k}`);
  }
});

test('장면 4: CFS는 응답이 평소에 가깝고 비선점은 배치가 끝날 때까지 기다린다', () => {
  const cfs = M.simulate('cfs', { case: 'cfs' });
  const non = M.simulate('cfs', { case: 'nonpre' });
  assert.ok(cfs.response >= 31 && cfs.response <= 35, String(cfs.response));
  assert.ok(non.response > 2000, String(non.response));
  // 대기 중인 API의 vruntime은 늘지 않는다
  for (const s of cfs.steps) {
    const api = s.tables[0].rows.find((r) => r.vals.name === 'API');
    if (api.vals.state === '대기') assert.ok(api.vals.vr <= 2);
  }
});

test('"실험에서 잰 값" 칸의 숫자가 원자료에서 다시 계산한 값과 같다', () => {
  const us = (model, cpus) => {
    const v = PING.filter((r) => r.model === model && JSON.stringify(r.params.cpus) === JSON.stringify(cpus) && r.run > 0).map((r) => r.us_per_roundtrip);
    assert.equal(v.length, 3);
    return [median(v), Math.min(...v), Math.max(...v)];
  };
  const fmt = (xs, d) => `${xs[0].toFixed(d)} [${xs[1].toFixed(d)}~${xs[2].toFixed(d)}]`;
  const pm = measured('pingpong');
  assert.ok(pm.includes(fmt(us('self', [0]), 3)), fmt(us('self', [0]), 3));
  assert.ok(pm.includes(fmt(us('pair', [0]), 3)), fmt(us('pair', [0]), 3));
  assert.ok(pm.includes(fmt(us('pair', [0, 1]), 2)), fmt(us('pair', [0, 1]), 2));
  const wall = (buf) => median(COPY.filter((r) => r.params && r.params.buf === buf && r.run > 0).map((r) => r.wall_s));
  const w1 = wall(1); const w64 = wall(65536);
  if (Number.isFinite(w1)) assert.ok(pm.includes(`1B ${w1.toFixed(3)}초`), String(w1));
  if (Number.isFinite(w64)) assert.ok(pm.includes(`64KB ${w64.toFixed(5)}초`), String(w64));
  const sm = measured('sched');
  for (const r of SCHED.filter((x) => x.scene === '1-convoy')) assert.ok(sm.includes(String(r.avg_wait)), `${r.model} ${r.avg_wait}`);
  for (const r of SCHED.filter((x) => x.scene === '2-starvation')) assert.ok(sm.includes(`${r.wait_A}ms`) || sm.includes(`${r.wait_A.toFixed(0)}ms`), `${r.model} ${r.wait_A}`);
});

test('앞 단계의 그림이 뒤 단계의 변경에 영향받지 않는다', () => {
  const sim = M.simulate('life', { case: 'zombie' });
  assert.equal(sim.steps[1].tables[0].rows.find((r) => r.vals.pid === 10).vals.stat, 'S');
  const pp = M.simulate('pingpong', { case: 'same' });
  assert.equal(pp.steps[0].tables[0].rows[0].vals.state, '실행');
});
