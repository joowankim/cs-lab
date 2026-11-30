// CPU 관계도의 설명용 모형. 브라우저에서는 window.CpuModel, Node.js에서는 require로 쓴다.
// 프로세스 일생(fork·exec·wait, 좀비·고아), 파이프 왕복의 상태 전이와 스위칭, 스케줄링 방식(FCFS·SJF·RR),
// CFS의 vruntime과 선점을 작은 표로 한 단계씩 따라간다.
// 단계마다 표의 행(그 단계가 끝난 뒤의 값)과 표시(지금 행, 바뀐 행, 경고, 지운 행), 개수를 돌려준다.
// 단계는 이벤트의 순서이고 시간 길이가 아니다(스케줄링 장면의 ms는 모형 시각).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CpuModel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSION = '2026-12-01';
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const push = (steps, s) => steps.push(clone(s));
  const r3 = (x) => Math.round(x * 1000) / 1000;

  // 표 하나: 이름, 역할, 칼럼, 행([{vals, cls, hot, tag, tagCls}])
  const table = (title, role, cols, rows) => ({ title, role, cols, rows });
  const col = (key, label) => ({ key, label });

  // ---------- 장면 1: 프로세스 일생 ----------
  // PID·PPID·STAT·CMD는 experiments/08-process-cpu/results/2026-11-24T201748-bundle1-{init,noinit}.txt와 같다.
  const PS_COLS = [col('pid', 'PID'), col('ppid', 'PPID'), col('stat', 'STAT'), col('cmd', 'CMD')];
  const LIFE_CASES = {
    zombie: { label: '좀비: 부모가 30초 뒤 거둠', ran: true },
    orphanInit: { label: '고아: PID 1이 tini(--init)', ran: true },
    orphanSleep: { label: '고아: PID 1이 sleep infinity', ran: true },
    exec: { label: 'exec 앞뒤 PID', ran: true },
  };

  function life(cfg) {
    const steps = [];
    const ps = [];
    const row = (pid, ppid, stat, cmd) => ({ vals: { pid, ppid, stat, cmd } });
    const find = (pid) => ps.find((r) => r.vals.pid === pid);
    const mark = (marks) => { for (const r of ps) { r.cls = ''; r.hot = []; r.tag = ''; } for (const [pid, cls, hot, tag, tagCls] of marks) { const r = find(pid); if (r) Object.assign(r, { cls, hot: hot || [], tag: tag || '', tagCls: tagCls || '' }); } };
    const step = (note, line, tally, extra) => push(steps, Object.assign({ note, line, tally, tables: [table('프로세스 테이블', 'ps -o pid,ppid,stat,cmd', PS_COLS, ps)] }, extra || {}));
    let sql;

    if (cfg.case === 'zombie') {
      sql = ['pid = os.fork()', 'if pid == 0:            # 자식', '    time.sleep(1)', '    os._exit(3)', 'else:                   # 부모', '    time.sleep(30)      # (가) 거두지 않고 기다림', '    pid, status = os.waitpid(pid, 0)   # (나) 거둠', '    print(os.waitstatus_to_exitcode(status))'];
      ps.push(row(7, 0, 'S', 'sh run_bundle1.sh'), row(8, 7, 'S', 'python zombie.py'));
      mark([[8, 'cur']]);
      step('부모 8이 실행 중이다. 아직 자식이 없다.', [0], [['좀비', 0], ['거둔 자식', 0]]);
      ps.push(row(10, 8, 'S', 'python zombie.py'));
      mark([[10, 'new', ['pid', 'ppid'], 'fork', 't-true']]);
      step('fork()가 자식 10을 만든다. 자식의 PPID는 부모 8이고, 1초 동안 잠든다(S).', [0, 1, 2], [['좀비', 0], ['거둔 자식', 0]]);
      Object.assign(find(10).vals, { stat: 'Z', cmd: '[python] <defunct>' });
      mark([[10, 'warn', ['stat', 'cmd'], '좀비', 't-warn'], [8, 'read']]);
      step('자식이 종료 상태 3으로 끝난다. 메모리는 돌려주지만 부모가 받아 갈 PID와 종료 상태가 남아 STAT Z가 된다. 부모는 30초 동안 거두지 않는다.', [3, 5], [['좀비', 1], ['거둔 자식', 0]]);
      mark([[10, 'warn', ['stat'], 'kill -9 소용없음', 't-warn']]);
      step('좀비는 이미 끝난 프로세스라 시그널을 받을 실행 흐름이 없다. kill -9로 지울 수 없고, PID 하나를 계속 차지한다.', [5], [['좀비', 1], ['거둔 자식', 0]]);
      find(10).cls = 'dropped';
      mark([[10, 'dropped', [], '거둠', 't-true'], [8, 'cur']]);
      step('부모가 waitpid()로 자식 10을 거둔다. 종료 상태 3을 받고(reaped exitcode=3), 프로세스 테이블에서 10이 사라진다.', [6, 7], [['좀비', 0], ['거둔 자식', 1], ['종료 상태', 3]]);
    } else if (cfg.case === 'exec') {
      sql = ['print(f"before exec pid={os.getpid()}")', 'os.execvp("sh", ["sh", "-c",', '    \'echo "after exec pid=$$"; ps -o pid,ppid,stat,cmd -p $$\'])'];
      ps.push(row(7, 0, 'S', 'sh run_bundle1.sh'), row(22, 7, 'R', 'python exec_pid.py'));
      mark([[22, 'cur', ['pid']]]);
      step('python exec_pid.py가 PID 22로 실행 중이다(before exec pid=22).', [0], [['PID 22의 프로그램', 'python']]);
      Object.assign(find(22).vals, { stat: 'S', cmd: 'sh -c echo "after exec pid=$$"; ps ...' });
      mark([[22, 'new', ['cmd'], 'exec', 't-true']]);
      step('exec는 같은 프로세스 안에서 실행할 프로그램만 sh로 바꾼다. PID 22와 PPID 7은 그대로다(after exec pid=22).', [1, 2], [['PID 22의 프로그램', 'sh']]);
    } else {
      const init = cfg.case === 'orphanInit';
      sql = ['pid = os.fork()', 'if pid == 0:            # 자식: 3초 일함', '    print(os.getppid())  # ppid_before', '    time.sleep(3)', '    print(os.getppid())  # ppid_after', '    os._exit(0)', 'else:                   # 부모: 1초 뒤 먼저 끝남', '    time.sleep(1)'];
      const parent = init ? 12 : 7;
      ps.push(init ? row(1, 0, 'Ss', '/sbin/docker-init -- sh run_bundle1.sh') : row(1, 0, 'Ss', 'sleep infinity'));
      if (init) ps.push(row(7, 1, 'S', 'sh run_bundle1.sh'));
      ps.push(row(parent, init ? 7 : 1, 'S', 'python orphan.py'));
      mark([[1, 'read', [], 'PID 1'], [parent, 'cur']]);
      step(`컨테이너의 PID 1은 ${init ? 'tini(docker-init)' : 'sleep infinity'}다. 부모 ${parent}이 실행 중이다.`, [0], [['좀비', 0], ['고아', 0]]);
      ps.push(row(13, parent, 'S', 'python orphan.py'));
      mark([[1, 'read', [], 'PID 1'], [13, 'new', ['ppid'], 'fork', 't-true']]);
      step(`fork()가 자식 13을 만든다(ppid_before=${parent}).`, [0, 1, 2], [['좀비', 0], ['고아', 0]]);
      find(parent).cls = 'dropped';
      mark([[1, 'read', [], 'PID 1'], [parent, 'dropped', [], '끝남']]);
      step(`부모 ${parent}이 1초 뒤 먼저 끝난다. 자식 13은 부모를 잃은 고아가 된다.`, [6, 7], [['좀비', 0], ['고아', 1]]);
      ps.splice(ps.indexOf(find(parent)), 1);
      find(13).vals.ppid = 1;
      mark([[1, 'hit', [], '새 부모'], [13, 'new', ['ppid'], '입양', 't-true']]);
      step('커널이 고아 13을 PID 1에 입양시킨다(reparenting). PPID가 1로 바뀐다(ppid_after=1). 자식은 부모가 끝난 것을 알 필요가 없다.', [4], [['좀비', 0], ['고아', 1]]);
      Object.assign(find(13).vals, { stat: 'Z', cmd: '[python] <defunct>' });
      mark([[1, 'hit', [], '새 부모'], [13, 'warn', ['stat'], '좀비', 't-warn']]);
      step('자식 13이 끝난다. 종료 상태를 받아 갈 부모는 이제 PID 1이다. 거두기 전까지는 Z다.', [5], [['좀비', 1], ['고아', 0]]);
      if (init) {
        find(13).cls = 'dropped';
        mark([[1, 'hit', [], 'wait()'], [13, 'dropped', [], '거둠', 't-true']]);
        step('tini는 SIGCHLD를 받고 wait()로 13을 거둔다. 자식이 끝난 뒤 ps에 13이 남지 않았다(실험 판 A).', [5], [['좀비', 0], ['고아', 0]]);
      } else {
        mark([[1, 'read', [], '거두지 않음'], [13, 'warn', ['stat', 'ppid'], '남음', 't-warn']]);
        step('sleep infinity는 자식을 거두지 않는다. 13이 PPID 1, STAT Z로 계속 남는다(실험 판 B). docker run --init을 쓰면 막는다.', [5], [['좀비', 1], ['고아', 0]]);
      }
    }
    return { steps, sql, ran: true };
  }

  // ---------- 장면 2: 파이프 왕복의 상태와 스위칭 ----------
  // 왕복 하나를 따라간다. 시스템 콜·스위칭 수 규칙은 experiments/08-process-cpu/python/pingpong.py와 같다.
  const PP_CASES = {
    self: { label: 'self: 한 프로세스가 자기 파이프로' },
    same: { label: 'pair-same: 부모·자식 모두 CPU 0' },
    two: { label: 'pair-two: CPU 0, 1' },
  };
  const P_COLS = [col('who', '프로세스'), col('cpu', 'CPU'), col('state', '상태'), col('stat', 'STAT')];
  const C_COLS = [col('cpu', 'CPU'), col('run', '지금 실행'), col('mode', '상태')];
  const PIPE_COLS = [col('pipe', '파이프'), col('bytes', '안에 든 바이트')];
  const ST = { run: ['실행', 'R'], ready: ['준비', 'R'], wait: ['대기', 'S'] };

  function pingpong(cfg) {
    const steps = [];
    const c = cfg.case;
    let syscalls = 0;
    let switches = 0;
    let wakes = 0;
    const procs = c === 'self' ? [{ who: '부모', cpu: 'CPU 0', st: 'run' }] : [{ who: '부모', cpu: 'CPU 0', st: 'run' }, { who: '자식', cpu: c === 'same' ? 'CPU 0' : 'CPU 1', st: 'wait' }];
    const cpus = c === 'two' ? [{ cpu: 'CPU 0', run: '부모', mode: '실행 중' }, { cpu: 'CPU 1', run: '-', mode: '유휴 상태' }] : [{ cpu: 'CPU 0', run: '부모', mode: '실행 중' }];
    const pipes = c === 'self' ? [{ pipe: 'r ← w (자기 것)', bytes: '' }] : [{ pipe: 'a: 부모 → 자식', bytes: '' }, { pipe: 'b: 자식 → 부모', bytes: '' }];
    const pRow = (p, cls, hot, tag) => ({ vals: { who: p.who, cpu: p.cpu, state: ST[p.st][0], stat: ST[p.st][1] }, cls: cls || '', hot: hot || [], tag: tag || '', tagCls: tag ? 't-true' : '' });
    const snap = (note, line, marks) => {
      marks = marks || {};
      push(steps, {
        note, line,
        tables: [
          table('프로세스', '상태와 STAT', P_COLS, procs.map((p) => pRow(p, (marks.p || {})[p.who], (marks.ph || {})[p.who], (marks.pt || {})[p.who]))),
          table('CPU', '누가 쓰는가', C_COLS, cpus.map((x) => ({ vals: x, cls: (marks.c || {})[x.cpu] || (x.mode === '유휴 상태' ? 'read' : ''), hot: (marks.ch || {})[x.cpu] || [] }))),
          table('파이프', '커널 버퍼', PIPE_COLS, pipes.map((x) => ({ vals: { pipe: x.pipe, bytes: x.bytes || '비어 있음' }, cls: (marks.b || {})[x.pipe] || '' }))),
        ],
        tally: [['시스템 콜', syscalls], ['스위칭', switches]].concat(c === 'two' ? [['CPU 깨우기', wakes]] : []),
      });
    };
    let sql;
    if (c === 'self') {
      sql = ['r, w = os.pipe()', 'for _ in range(n):', '    os.write(w, b"x")', '    os.read(r, 1)'];
      snap('부모 하나가 CPU 0에서 실행 중이다. 파이프는 비어 있다.', [0]);
      syscalls++; pipes[0].bytes = 'x';
      snap('write 시스템 콜: 유저 모드에서 커널 모드로 들어가 x를 커널 버퍼에 넣고 돌아온다.', [2], { b: { [pipes[0].pipe]: 'new' } });
      syscalls++; pipes[0].bytes = '';
      snap('read 시스템 콜: 버퍼에 x가 있으니 기다리지 않고 바로 읽는다. 왕복 하나에 시스템 콜 2번, 스위칭 0번이다.', [3], { p: { 부모: 'cur' } });
      return { steps, sql, ran: true };
    }
    sql = ['# 부모', 'os.write(a_w, b"x")', 'os.read(b_r, 1)      # 답이 올 때까지 기다림', '# 자식', 'os.read(a_r, 1)      # 일이 올 때까지 기다림', 'os.write(b_w, b"y")'];
    const P = procs[0];
    const K = procs[1];
    snap('부모가 CPU 0에서 실행 중이다. 자식은 빈 파이프 a를 read하다가 대기 상태(S)다.' + (c === 'two' ? ' 할 일이 없는 CPU 1은 유휴 상태다.' : ''), [0], { p: { 부모: 'cur' } });
    syscalls++; pipes[0].bytes = 'x'; K.st = 'ready';
    if (c === 'two') { wakes++; cpus[1].mode = '깨어나는 중'; }
    snap('부모가 a에 x를 쓴다(시스템 콜 1). 커널이 기다리던 자식을 깨워 준비 상태(R)로 옮긴다. 아직 실행은 아니다.' + (c === 'two' ? ' 자식의 CPU 1이 유휴 상태라 프로세서 간 인터럽트로 깨워야 한다.' : ''), [1], { p: { 자식: 'new' }, ph: { 자식: ['state', 'stat'] }, pt: { 자식: '깨움' }, b: { [pipes[0].pipe]: 'new' }, c: c === 'two' ? { 'CPU 1': 'warn' } : {} });
    if (c === 'same') {
      syscalls++; P.st = 'wait';
      snap('부모가 빈 b를 read한다(시스템 콜 2). 기다려야 하므로 실행 → 대기(S). CPU 0이 빈다.', [2], { p: { 부모: 'warn' }, ph: { 부모: ['state', 'stat'] } });
      switches++; K.st = 'run'; cpus[0].run = '자식';
      snap('스위칭 1: 스케줄러가 준비 상태의 자식을 골라 CPU 0에 올린다(준비 → 실행). 부모의 레지스터는 저장되고 자식의 것이 복원된다.', [4], { p: { 자식: 'cur' }, ph: { 자식: ['state'] }, c: { 'CPU 0': 'hit' }, ch: { 'CPU 0': ['run'] } });
    } else {
      switches++; K.st = 'run'; cpus[1].run = '자식'; cpus[1].mode = '실행 중';
      syscalls++; P.st = 'wait'; cpus[0].run = '-'; cpus[0].mode = '유휴 상태';
      snap('CPU 1이 깨어나 자식을 실행한다. 그사이 부모는 빈 b를 read해 대기(S)로 가고(시스템 콜 2), 할 일이 없는 CPU 0은 유휴 상태로 들어간다.', [2, 4], { p: { 자식: 'cur', 부모: 'warn' }, ph: { 자식: ['state'], 부모: ['state', 'stat'] }, c: { 'CPU 0': 'read', 'CPU 1': 'hit' } });
    }
    syscalls++; pipes[0].bytes = '';
    snap('자식이 a에서 x를 읽는다(시스템 콜 3). 버퍼에 있으니 바로 읽는다.', [4], { p: { 자식: 'cur' }, b: { [pipes[0].pipe]: 'read' } });
    syscalls++; pipes[1].bytes = 'y'; P.st = 'ready';
    if (c === 'two') { wakes++; cpus[0].mode = '깨어나는 중'; }
    snap('자식이 b에 y를 쓴다(시스템 콜 4). 커널이 부모를 깨워 대기 → 준비(R).' + (c === 'two' ? ' 이번에는 CPU 0을 깨워야 한다.' : ''), [5], { p: { 부모: 'new' }, ph: { 부모: ['state', 'stat'] }, pt: { 부모: '깨움' }, b: { [pipes[1].pipe]: 'new' }, c: c === 'two' ? { 'CPU 0': 'warn' } : {} });
    if (c === 'same') {
      K.st = 'wait'; switches++; P.st = 'run'; cpus[0].run = '부모';
      snap('자식이 다음 일을 기다리며 빈 a를 read해 대기(S)로 간다(이 read는 다음 왕복의 몫). 스위칭 2: 스케줄러가 부모를 CPU 0에 올린다. 왕복 하나에 시스템 콜 4번, 스위칭 2번이다.', [4, 2], { p: { 부모: 'cur', 자식: 'warn' }, ph: { 부모: ['state'], 자식: ['state', 'stat'] }, c: { 'CPU 0': 'hit' }, ch: { 'CPU 0': ['run'] } });
    } else {
      K.st = 'wait'; cpus[1].run = '-'; cpus[1].mode = '유휴 상태'; switches++; P.st = 'run'; cpus[0].run = '부모'; cpus[0].mode = '실행 중';
      snap('CPU 0이 깨어나 부모를 실행하고, 자식은 빈 a를 read해 대기로 가며 CPU 1은 다시 유휴 상태가 된다. 왕복마다 CPU 둘이 번갈아 잠들고 깨어난다.', [2, 4], { p: { 부모: 'cur', 자식: 'warn' }, ph: { 부모: ['state'], 자식: ['state', 'stat'] }, c: { 'CPU 0': 'hit', 'CPU 1': 'read' } });
    }
    pipes[1].bytes = '';
    snap('부모가 b에서 y를 읽는다. 왕복 하나가 끝났다.', [2], { p: { 부모: 'cur' }, b: { [pipes[1].pipe]: 'read' } });
    return { steps, sql, ran: true };
  }

  // ---------- 장면 3: 스케줄링 방식 ----------
  // simulate()는 experiments/08-process-cpu/python/sched_sim.py의 simulate()를 옮긴 것이다.
  // 같은 일이 이어서 실행된 구간은 단계 하나로 합친다.
  const SCHED_JOBS = [['A', 0, 100], ['B', 0, 5], ['C', 0, 5]];
  const SCHED_CASES = {
    fcfs: { label: 'FCFS', policy: 'fcfs' },
    sjf: { label: 'SJF', policy: 'sjf' },
    rr1: { label: 'RR 1ms', policy: 'rr', quantum: 1 },
    rr5: { label: 'RR 5ms', policy: 'rr', quantum: 5 },
    rr20: { label: 'RR 20ms', policy: 'rr', quantum: 20 },
    rr100: { label: 'RR 100ms', policy: 'rr', quantum: 100 },
  };
  const SWITCH_COST = 0.1;

  function simulate(jobsIn, policy, opts) {
    opts = opts || {};
    const quantum = opts.quantum;
    const switchCost = opts.switch_cost || 0;
    const aging = opts.aging || 0;
    const jobs = [...jobsIn].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const left = {}; const arrive = {}; const burst = {};
    for (const [n, a, b] of jobs) { left[n] = b; arrive[n] = a; burst[n] = b; }
    const done = {}; const firstRun = {};
    const ready = [];
    const segs = [];
    let i = 0; let t = 0; let switches = 0; let last = null;
    const admit = (upto) => { while (i < jobs.length && jobs[i][1] <= upto) { ready.push(jobs[i][0]); i++; } };
    while (Object.keys(done).length < jobs.length) {
      admit(t);
      if (!ready.length) { t = jobs[i][1]; continue; }
      let name;
      if (policy === 'fcfs' || policy === 'rr') name = ready.shift();
      else {
        let best = 0;
        const key = (n) => [left[n] - aging * (t - arrive[n]), arrive[n]];
        for (let k = 1; k < ready.length; k++) { const a = key(ready[k]); const b = key(ready[best]); if (a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])) best = k; }
        name = ready.splice(best, 1)[0];
      }
      let sw = false;
      if (last !== null && last !== name) { t += switchCost; switches++; sw = true; }
      if (!(name in firstRun)) firstRun[name] = t;
      const run = policy !== 'rr' ? left[name] : Math.min(quantum, left[name]);
      const start = t;
      t += run; left[name] -= run; last = name;
      admit(t);
      if (left[name] > 0) ready.push(name); else done[name] = t;
      segs.push({ name, start: r3(start), end: r3(t), sw, left: { ...left }, ready: [...ready], done: { ...done } });
    }
    const waits = {}; const resp = {};
    for (const n of Object.keys(done)) { waits[n] = r3(done[n] - arrive[n] - burst[n]); resp[n] = r3(firstRun[n] - arrive[n]); }
    return { waits, resp, switches, end: r3(t), segs, firstRun };
  }

  function summary(res) {
    const names = Object.keys(res.waits);
    const short = names.filter((n) => n !== 'A').map((n) => res.waits[n]);
    return {
      avg_wait: r3(names.reduce((s, n) => s + res.waits[n], 0) / names.length),
      wait_A: res.waits.A,
      max_wait_short: short.length ? Math.max(...short) : null,
      avg_response: r3(names.reduce((s, n) => s + res.resp[n], 0) / names.length),
      switches: res.switches,
      end: res.end,
    };
  }

  const JOB_COLS = [col('name', '일'), col('burst', '실행 시간'), col('left', '남은 시간'), col('state', '상태'), col('wait', '대기')];
  const SEG_COLS = [col('span', '구간 ms'), col('name', '실행'), col('note', '')];

  function sched(cfg) {
    const def = SCHED_CASES[cfg.case];
    const opts = def.policy === 'rr' ? { quantum: def.quantum, switch_cost: SWITCH_COST } : {};
    const res = simulate(SCHED_JOBS, def.policy, opts);
    // 같은 일이 이어진 구간을 합친다.
    const merged = [];
    for (const s of res.segs) {
      const prev = merged[merged.length - 1];
      if (prev && prev.name === s.name && !s.sw) { prev.end = s.end; prev.left = s.left; prev.ready = s.ready; prev.done = s.done; prev.n++; } else merged.push({ ...s, n: 1 });
    }
    const steps = [];
    const sql = def.policy === 'fcfs' ? ['ready = 도착 순서대로', 'name = ready.popleft()        # 먼저 온 일', 'run = left[name]               # 끝까지 실행']
      : def.policy === 'sjf' ? ['ready = 도착한 일들', 'name = min(ready, key=남은 실행 시간)', 'run = left[name]               # 끝까지 실행']
        : ['ready = 도착 순서대로', 'name = ready.popleft()', `run = min(${def.quantum}, left[name])  # 타임 슬라이스`, 'if 남았으면: ready.append(name)  # 줄 끝으로', `if 다른 일로 바꾸면: t += ${SWITCH_COST}  # 전환 비용`];
    const jobRows = (k) => {
      const seg = merged[k];
      return SCHED_JOBS.map(([n, , b]) => {
        const isDone = n in seg.done;
        const running = seg.name === n;
        const wait = isDone ? r3(seg.done[n] - b) : null;
        return { vals: { name: n, burst: `${b}ms`, left: `${seg.left[n]}ms`, state: isDone && !running ? '끝남' : running ? (isDone ? '실행 → 끝남' : '실행') : '준비', wait: wait === null ? '' : `${wait}ms` }, cls: running ? 'cur' : isDone ? 'read' : '', hot: running ? ['left'] : [] };
      });
    };
    const segRows = (k) => merged.slice(0, k + 1).map((s, j) => ({ vals: { span: `${s.start}~${s.end}`, name: s.name, note: (s.sw ? '전환 0.1ms 뒤 ' : '') + (s.n > 1 ? `${s.n}번 이어서` : '') }, cls: j === k ? 'new' : '' }));
    merged.forEach((s, k) => {
      const doneNow = Object.keys(s.done);
      const avg = doneNow.length ? r3(doneNow.reduce((acc, n) => acc + (s.done[n] - SCHED_JOBS.find((j) => j[0] === n)[2]), 0) / doneNow.length) : '-';
      let note = `${s.start}ms에 ${s.name}을 고른다${s.sw ? '(다른 일로 바꿔 전환 비용 0.1ms를 먼저 쓴다)' : ''}. ${s.end}ms까지 실행한다`;
      note += s.done[s.name] !== undefined && s.left[s.name] === 0 ? `. ${s.name}이 끝난다(대기 ${r3(s.done[s.name] - SCHED_JOBS.find((j) => j[0] === s.name)[2])}ms).` : `. ${s.name}은 ${s.left[s.name]}ms 남아 줄 끝으로 간다.`;
      push(steps, {
        note,
        line: def.policy === 'rr' ? (s.sw ? [1, 2, 4] : [1, 2]).concat(s.left[s.name] > 0 ? [3] : []) : [1, 2],
        tables: [table('일', '0ms에 A·B·C가 이 순서로 도착', JOB_COLS, jobRows(k)), table('실행 기록', '모형 시각', SEG_COLS, segRows(k))],
        tally: [['시각', `${s.end}ms`], ['전환', merged.slice(0, k + 1).filter((x) => x.sw).length], ['끝난 일 평균 대기', avg === '-' ? '-' : `${avg}ms`]],
      });
    });
    const sum = summary(res);
    const lastStep = steps[steps.length - 1];
    lastStep.note += ` 세 일의 평균 대기 ${sum.avg_wait}ms, 평균 응답 ${sum.avg_response}ms, 전환 ${sum.switches}번.`;
    return { steps, sql, ran: true, summary: sum };
  }

  // ---------- 장면 4: CFS와 선점 ----------
  // 코어 하나, 우선순위 같음. 배치 B1·B2는 CPU만 쓰고(각 2,000ms), API는 10ms에 요청을 받아 CPU 1ms → DB 대기 30ms → CPU 1ms로 응답한다.
  // CFS: 1ms마다 실행 중인 작업의 vruntime을 1 늘린다. 한 번에 최대 3ms 실행(타임 슬라이스), 그 뒤 vruntime이 가장 작은 작업을 고른다.
  // 깨어난 작업은 vruntime을 max(자기 값, 가장 작은 vruntime − 3)으로 맞추고, 실행 중인 작업보다 1 넘게 작으면 바로 선점한다.
  // 비선점: 실행 중인 작업이 끝나거나 대기할 때만 다음(vruntime이 가장 작은 작업)을 고른다.
  // 실험에서 재지 않은 모형이다. 리눅스의 실제 값(타임 슬라이스, 깨어날 때 빼는 값)은 버전과 설정에 따라 다르다.
  const CFS_CASES = {
    cfs: { label: 'CFS(선점)' },
    nonpre: { label: '비선점: 끝나거나 대기할 때만' },
  };
  const SLICE = 3;
  const SLEEPER = 3;
  const GRAN = 1;
  const T_REQ = 10;
  const DB_WAIT = 30;
  const BATCH_MS = 2000;
  const V_COLS = [col('name', '작업'), col('state', '상태'), col('vr', 'vruntime'), col('used', '쓴 CPU'), col('left', '남은 일')];

  // 조사: B1(비원)은 받침이 있고 B2(비투)·API(에이피아이)는 없다.
  const jo = (n, a, b) => n + (n === 'B1' ? a : b);

  function cfsSim(preempt) {
    const tasks = [
      { name: 'B1', vr: 0, used: 0, state: 'ready', left: BATCH_MS, kind: 'batch' },
      { name: 'B2', vr: 0, used: 0, state: 'ready', left: BATCH_MS, kind: 'batch' },
      { name: 'API', vr: 0, used: 0, state: 'wait', left: 0, kind: 'api', phase: 0, wakeAt: T_REQ },
    ];
    const ev = [];
    let cur = null;
    let ran = 0;
    let t = 0;
    let respDone = null;
    const by = (n) => tasks.find((x) => x.name === n);
    const runnable = () => tasks.filter((x) => x.state === 'ready' || x.state === 'run');
    const minVr = () => Math.min(...runnable().map((x) => x.vr));
    const pick = () => { const rs = tasks.filter((x) => x.state === 'ready'); rs.sort((a, b) => a.vr - b.vr || tasks.indexOf(a) - tasks.indexOf(b)); return rs[0] || null; };
    const log = (kind, note, extra) => ev.push(Object.assign({ t, kind, note, cur: cur ? cur.name : null, tasks: clone(tasks) }, extra || {}));
    const dispatch = (why) => {
      const nx = pick();
      if (!nx) { cur = null; return; }
      if (cur && cur.state === 'run') cur.state = 'ready';
      cur = nx; cur.state = 'run'; ran = 0;
      log('pick', why);
    };
    dispatch('0ms: 배치 B1·B2가 준비 상태, API는 요청을 기다리는 대기 상태다. vruntime이 같으면 먼저 만든 B1을 고른다.');
    while (respDone === null && t < 10000) {
      // 깨어나기
      const api = by('API');
      if (api.state === 'wait' && api.wakeAt === t) {
        const before = api.vr;
        const m = runnable().length ? minVr() : api.vr;
        api.vr = Math.max(api.vr, m - SLEEPER);
        api.state = 'ready';
        api.left = 1;
        const what = api.phase === 0 ? `${t}ms: 요청이 와서 API가 깨어난다(대기 → 준비)` : `${t}ms: DB 응답이 와서 API가 깨어난다(대기 → 준비)`;
        const lifted = api.vr !== before ? ` 대기하는 동안 그대로였던 vruntime을 '가장 작은 값 − ${SLEEPER}'까지 끌어올린다: ${before} → ${m} − ${SLEEPER} = ${api.vr}.` : ` vruntime은 ${api.vr} 그대로다(가장 작은 값 − ${SLEEPER}보다 이미 크거나 같음).`;
        if (preempt && cur && api.vr + GRAN < cur.vr) {
          log('wake', `${what}.${lifted} 실행 중인 ${cur.name}(${cur.vr})보다 작으므로 선점한다.`, { hot: 'API' });
          dispatch(`${t}ms: ${jo(cur.name, '을', '를')} 멈추고(실행 → 준비) API를 실행한다.`);
        } else {
          log('wake', `${what}.${lifted}${!cur ? ' CPU가 비어 있다.' : preempt ? '' : ` 비선점이라 실행 중인 ${jo(cur.name, '이', '가')} 끝나거나 대기할 때까지 기다린다.`}`, { hot: 'API' });
        }
      }
      if (!cur) dispatch(`${t}ms: CPU가 비어 다음을 고른다.`);
      if (!cur) { const w = tasks.filter((x) => x.state === 'wait').map((x) => x.wakeAt); log('idle', `${t}ms: 준비 상태인 작업이 없어 CPU가 논다.`); t = Math.min(...w); continue; }
      // 1ms 실행
      cur.vr += 1; cur.used += 1; cur.left -= 1; ran += 1; t += 1;
      if (cur.left === 0) {
        if (cur.kind === 'api') {
          if (cur.phase === 0) { cur.state = 'wait'; cur.phase = 1; cur.wakeAt = t + DB_WAIT; log('block', `${t}ms: API가 CPU 1ms를 쓰고 DB에 묻는다. 답이 올 때까지 대기 상태로 가고 CPU를 내놓는다.`); }
          else { cur.state = 'done'; respDone = t; log('done', `${t}ms: API가 응답을 보낸다. 요청 도착(${T_REQ}ms)부터 ${t - T_REQ}ms 걸렸다(평소 31ms).`); break; }
          cur = null; dispatch(`${t}ms: 다음으로 vruntime이 가장 작은 작업을 고른다.`);
        } else {
          cur.state = 'done'; log('done', `${t}ms: ${jo(cur.name, '이', '가')} 일을 끝낸다.`); cur = null; const tie = tasks.filter((x) => x.state === 'ready').map((x) => x.vr); dispatch(`${t}ms: 다음으로 vruntime이 가장 작은 작업을 고른다${tie.length > 1 && tie.every((v) => v === tie[0]) ? `(남은 작업의 vruntime이 ${tie[0]}으로 같아 먼저 만든 작업)` : ''}.`);
        }
        continue;
      }
      if (preempt && ran >= SLICE) {
        const others = tasks.filter((x) => x.state === 'ready');
        if (others.length && Math.min(...others.map((x) => x.vr)) <= cur.vr) dispatch(`${t}ms: ${jo(cur.name, '이', '가')} 타임 슬라이스 ${SLICE}ms를 다 써서(타이머 인터럽트) vruntime이 가장 작은 작업으로 바꾼다.`);
        else ran = 0;
      }
    }
    return { ev, response: respDone - T_REQ };
  }

  function cfs(cfg) {
    const sim = cfsSim(cfg.case === 'cfs');
    const steps = [];
    const sql = cfg.case === 'cfs'
      ? ['매 1ms: 실행 중인 작업.vruntime += 1', `${SLICE}ms를 쓰면: vruntime이 가장 작은 작업으로 바꿈`, `깨어나면: vruntime = max(자기 값, 가장 작은 값 − ${SLEEPER})`, '   그 값이 실행 중인 작업보다 작으면 바로 선점']
      : ['매 1ms: 실행 중인 작업.vruntime += 1', '끝나거나 대기할 때만: vruntime이 가장 작은 작업을 고름', '깨어나도 실행 중인 작업을 멈추지 않음'];
    // 비선점은 배치가 2,000ms씩 도는 동안 단계가 거의 없다. 선점은 3ms마다 바꾸므로 API가 응답할 때까지의 사건만 남긴다.
    let evs = sim.ev;
    if (cfg.case === 'cfs') {
      // 요청 전까지와 DB 대기 동안의 배치끼리 바꾸기는 처음 몇 번만 보이고 나머지는 한 단계로 묶는다.
      const out = [];
      let skipped = 0;
      let lastKept = null;
      for (const e of evs) {
        const between = e.kind === 'pick' && e.cur && e.cur.startsWith('B') && e.t > 13 && e.t < T_REQ + 1 + DB_WAIT - 1;
        if (between) { skipped++; lastKept = e; continue; }
        if (skipped) { out.push(Object.assign({}, lastKept, { note: `${lastKept.t}ms까지: API가 DB를 기다리는 동안 B1·B2가 ${SLICE}ms씩 번갈아 실행된다(${skipped}번 바꿈). 대기 중인 API의 vruntime은 늘지 않는다.` })); skipped = 0; }
        out.push(e);
      }
      evs = out;
    }
    for (const e of evs) {
      const rows = e.tasks.map((x) => ({
        vals: { name: x.name, state: { run: '실행', ready: '준비', wait: '대기', done: '끝남' }[x.state], vr: x.vr, used: `${x.used}ms`, left: x.kind === 'api' ? (x.state === 'done' ? '응답 보냄' : x.phase === 0 ? (x.state === 'wait' ? '요청 기다림' : 'CPU 1ms') : x.state === 'wait' ? 'DB 기다림' : 'CPU 1ms') : `${x.left}ms` },
        cls: x.state === 'run' ? 'cur' : x.name === e.hot ? 'new' : x.state === 'wait' || x.state === 'done' ? 'read' : '',
        hot: x.name === e.hot || x.state === 'run' ? ['vr'] : [],
      }));
      const api = e.tasks.find((x) => x.name === 'API');
      push(steps, {
        note: e.note,
        line: e.kind === 'wake' ? [2, 3] : e.kind === 'pick' ? [1] : [0],
        tables: [table('작업', '코어 하나, 우선순위 같음', V_COLS, rows)],
        tally: [['시각', `${e.t}ms`], ['지금 실행', e.cur || '-'], ['API 응답', e.kind === 'done' && api.state === 'done' ? `${sim.response}ms` : e.t >= T_REQ ? '기다리는 중' : '요청 전']],
      });
    }
    return { steps, sql, ran: false, response: sim.response };
  }

  // ---------- 장면 목록 ----------
  const SCENES = {
    life: { title: '프로세스 일생', choices: { case: LIFE_CASES }, run: life },
    pingpong: { title: '왕복과 상태 전이', choices: { case: PP_CASES }, run: pingpong },
    sched: { title: '스케줄링 방식', choices: { case: SCHED_CASES }, run: sched },
    cfs: { title: 'CFS와 선점', choices: { case: CFS_CASES }, run: cfs },
  };

  function normalize(scene, cfg) {
    const out = {};
    for (const [k, opts] of Object.entries(SCENES[scene].choices)) out[k] = cfg && cfg[k] in opts ? cfg[k] : Object.keys(opts)[0];
    return out;
  }
  const simulateScene = (scene, cfg) => SCENES[scene].run(normalize(scene, cfg));

  return { VERSION, SCENES, normalize, simulate: simulateScene, schedSim: simulate, schedSummary: summary, SCHED_JOBS, SWITCH_COST, cfsSim, T_REQ };
});
