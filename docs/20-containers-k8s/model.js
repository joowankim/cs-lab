// 컨테이너 관계도의 설명용 모형. 브라우저에서는 window.K8sModel, Node.js에서는 require로 쓴다.
// docker stop과 PID 1, 이미지 레이어 캐시, 메모리·CPU 제한, 쿠버네티스의 검사와 종료를
// 작은 표로 한 단계씩 따라간다. 단계마다 표의 행(그 단계가 끝난 뒤의 값)과 표시, 개수를 돌려준다.
// 단계는 이벤트의 순서이고 시간 길이가 아니다. 실측값은 content.js의 "실험에서 잰 값"에만 있다.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.K8sModel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSION = '2026-12-10';
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const push = (steps, s) => steps.push(clone(s));
  const table = (title, role, cols, rows) => ({ title, role, cols, rows });
  const col = (key, label) => ({ key, label });
  const r2 = (x) => Math.round(x * 100) / 100;

  // ---------- 장면 1: docker stop과 PID 1 ----------
  // 프로세스 줄은 실험의 docker top과 같은 모양이다(PID 번호는 컨테이너 안 번호로 줄여 그림).
  // 결과(걸린 시간대, 종료 코드, 로그)는 experiments/20-containers-k8s/results의 *-python-stop*.jsonl과 같다.
  const STOP_CASES = {
    shell: { label: 'CMD python app.py', file: 'Dockerfile.shell', chain: ['sh'], init: false, result: { time: '약 10초', exit: 137, log: '없음' } },
    exec: { label: 'CMD ["python","app.py"]', file: 'Dockerfile.exec', chain: [], init: false, result: { time: '1초 안', exit: 0, log: '있음' } },
    shellInit: { label: 'shell 형식 + --init', file: 'Dockerfile.shell', chain: ['sh'], init: true, result: { time: '1초 안', exit: 143, log: '없음' } },
    execInit: { label: 'exec 형식 + --init', file: 'Dockerfile.exec', chain: [], init: true, result: { time: '1초 안', exit: 0, log: '있음' } },
    script: { label: 'start.sh 끝 줄 python app.py', file: 'Dockerfile.script', chain: ['script'], init: false, result: { time: '약 10초', exit: 137, log: '없음' } },
    scriptExec: { label: 'start.sh 끝 줄 exec python app.py', file: 'Dockerfile.script-exec', chain: [], init: false, script: true, result: { time: '1초 안', exit: 0, log: '있음' } },
    shc: { label: 'CMD ["sh","-c","python app.py"]', file: 'Dockerfile.shc', chain: ['shc'], init: false, result: { time: '약 10초', exit: 137, log: '없음' } },
    shcExec: { label: 'CMD ["sh","-c","exec python app.py"]', file: 'Dockerfile.shc-exec', chain: [], init: false, result: { time: '1초 안', exit: 0, log: '있음' } },
  };
  const STOP_CODE = {
    shell: ['FROM python:3.13-slim', 'COPY app.py /app/', 'CMD python app.py              # shell 형식: /bin/sh -c "python app.py"'],
    exec: ['FROM python:3.13-slim', 'COPY app.py /app/', 'CMD ["python", "app.py"]       # exec 형식'],
    script: ['# start.sh', '#!/bin/sh', 'echo "starting…"', 'python app.py', '# Dockerfile', 'ENTRYPOINT ["./start.sh"]'],
    scriptExec: ['# start.sh', '#!/bin/sh', 'echo "starting…"', 'exec python app.py             # 셸을 python으로 바꿈', '# Dockerfile', 'ENTRYPOINT ["./start.sh"]'],
    shc: ['FROM python:3.13-slim', 'COPY app.py /app/', 'CMD ["sh", "-c", "python app.py"]'],
    shcExec: ['FROM python:3.13-slim', 'COPY app.py /app/', 'CMD ["sh", "-c", "exec python app.py"]'],
  };
  const SHELL_CMD = { sh: '/bin/sh -c python app.py', script: '/bin/sh ./start.sh', shc: 'sh -c python app.py' };
  const PS_COLS = [col('pid', 'PID'), col('ppid', 'PPID'), col('cmd', 'CMD'), col('handler', 'SIGTERM 처리 함수'), col('state', '상태')];

  function stop(cfg) {
    const c = STOP_CASES[cfg.case];
    const steps = [];
    const ps = [];
    const codeKey = cfg.case.replace('Init', '');
    const sql = STOP_CODE[codeKey].concat(c.init ? ['# docker run --init …  (PID 1에 tini)'] : []);
    let pid = 1;
    const add = (cmd, handler) => { const row = { vals: { pid, ppid: pid === 1 ? 0 : pid - 1, cmd, handler, state: '실행' } }; ps.push(row); pid++; return row; };
    const tini = c.init ? add('/sbin/docker-init -- …', '있음(자식에게 전달)') : null;
    const sh = c.chain.length ? add(SHELL_CMD[c.chain[0]], '없음') : null;
    const py = add('python app.py', '있음');
    if (pid > 2) { ps.forEach((r, k) => { if (k > 0) r.vals.ppid = ps[k - 1].vals.pid; }); }
    const pid1 = ps[0];
    const mark = (marks) => { for (const r of ps) { r.cls = r.vals.state === '끝남' ? 'dropped' : ''; r.hot = []; r.tag = ''; r.tagCls = ''; } for (const [row, cls, hot, tag, tagCls] of marks) Object.assign(row, { cls, hot: hot || [], tag: tag || '', tagCls: tagCls || '' }); };
    const tally = (t, ex, log) => [['걸린 시간', t], ['종료 코드', ex], ['shutting down 로그', log]];
    const step = (note, line, t) => push(steps, { note, line, tally: t, tables: [table('컨테이너 안의 프로세스', 'docker top 모양', PS_COLS, ps)] });

    mark([[pid1, 'cur', ['pid'], 'PID 1', 't-true']]);
    const who = pid1 === py ? 'python이 PID 1이다' : pid1 === tini ? 'tini가 PID 1이고 그 아래에 ' + (sh ? 'sh, 그 아래에 python이 있다' : 'python이 있다') : '셸이 PID 1이고 python은 그 자식이다';
    step(`컨테이너가 떴다. ${who}. python은 SIGTERM 처리 함수를 등록했다.` + (cfg.case === 'scriptExec' || cfg.case === 'shcExec' ? ' 셸의 exec가 자식을 만들지 않고 셸 프로세스를 python으로 바꿨다.' : ''), [sql.length - 1], tally('-', '-', '-'));

    mark([[pid1, 'warn', ['handler'], 'SIGTERM', 't-warn']]);
    step('docker stop이 컨테이너의 PID 1에만 SIGTERM을 보낸다. 다른 프로세스에는 보내지 않는다.', [], tally('0초', '-', '-'));

    if (pid1 === py) {
      py.vals.state = '정리 중';
      mark([[py, 'cur', ['state'], '받음', 't-true']]);
      step('python은 처리 함수가 있으므로 PID 1이어도 SIGTERM을 받는다. "shutting down"을 찍고 새 요청을 받지 않으며, 처리 중인 요청을 마친다.', [], tally('0초', '-', '있음'));
      py.vals.state = '끝남';
      mark([[py, 'dropped', [], '스스로 끝남', 't-true']]);
      step('"bye"를 찍고 종료 코드 0으로 끝난다. PID 1이 끝나 컨테이너도 끝난다.', [], tally(c.result.time, 0, '있음'));
    } else if (pid1 === tini) {
      const child = ps[1];
      mark([[tini, 'cur', ['handler'], '받아서 전달', 't-true'], [child, 'warn', [], 'SIGTERM', 't-warn']]);
      step('tini는 처리 함수로 SIGTERM을 받아 바로 아래 자식 하나에게 전한다.', [sql.length - 1], tally('0초', '-', '-'));
      if (child === py) {
        py.vals.state = '정리 중';
        mark([[py, 'cur', ['state'], '받음', 't-true']]);
        step('python이 SIGTERM을 받아 "shutting down"을 찍고 처리 중인 요청을 마친다.', [], tally('0초', '-', '있음'));
        py.vals.state = '끝남'; tini.vals.state = '끝남';
        mark([[py, 'dropped', [], '0으로 끝남', 't-true'], [tini, 'dropped', [], '따라 끝남']]);
        step('python이 0으로 끝나고, 자식이 끝난 tini도 0으로 끝난다.', [], tally(c.result.time, 0, '있음'));
      } else {
        sh.vals.state = '끝남';
        mark([[sh, 'dropped', ['state'], '기본 동작으로 끝남', 't-warn']]);
        step('sh는 PID 1이 아니므로 처리 함수가 없어도 SIGTERM의 기본 동작대로 바로 끝난다. python에게는 전하지 않는다.', [], tally('0초', '-', '없음'));
        tini.vals.state = '끝남';
        mark([[tini, 'dropped', [], '143', 't-warn'], [py, 'warn', [], '남음', 't-warn']]);
        step('자식이 끝난 tini가 143(= 128 + 15)으로 끝난다. PID 1이 끝났다.', [], tally('0초', 143, '없음'));
        py.vals.state = '끝남';
        mark([[py, 'dropped', [], 'SIGKILL', 't-warn']]);
        step('PID 1이 끝나면 커널이 같은 PID 이름공간의 나머지를 SIGKILL로 끝낸다. python은 SIGTERM을 받지 못해 로그가 없고 처리 중인 요청이 끊긴다.', [], tally(c.result.time, 143, '없음'));
      }
    } else {
      mark([[sh, 'warn', ['handler'], '버려짐', 't-warn'], [py, '', [], '모름']]);
      step('셸은 SIGTERM 처리 함수가 없다. 처리 함수가 없는 시그널은 커널이 PID 1에 전하지 않는다. 셸은 끝나지 않고 python은 SIGTERM을 받지 못한다.', [], tally('0초', '-', '없음'));
      mark([[sh, 'warn', [], '기다림', 't-warn'], [py, 'cur', [], '계속 실행']]);
      step('Docker가 10초(stop 기본 유예 시간)를 기다린다. 그동안 python은 처리 중인 요청을 계속 처리한다(3초 요청은 200).', [], tally('10초', '-', '없음'));
      sh.vals.state = '끝남';
      mark([[sh, 'dropped', [], 'SIGKILL', 't-warn']]);
      step('10초가 지나 Docker가 PID 1에 SIGKILL을 보낸다. SIGKILL은 막을 수 없어 셸이 끝난다.', [], tally('10초', 137, '없음'));
      py.vals.state = '끝남';
      mark([[py, 'dropped', [], 'SIGKILL', 't-warn']]);
      step('PID 1이 끝나 커널이 같은 이름공간의 python을 SIGKILL로 끝낸다. 종료 코드는 137(= 128 + 9)이다.', [], tally(c.result.time, 137, '없음'));
    }
    return { steps, sql, ran: true, result: c.result };
  }

  // ---------- 장면 2: 레이어 캐시 ----------
  // 줄과 결과(CACHED 여부)는 results/2026-12-08T205509-cache.txt, 205918-cache-reqedit.txt, 2026-12-09T195029-cache-readme.txt와 같다.
  const CACHE_CASES = {
    badApp: { label: '소스 먼저 · app.py 고침', file: 'bad', edit: 'app.py' },
    goodApp: { label: '목록 먼저 · app.py 고침', file: 'good', edit: 'app.py' },
    goodReq: { label: '목록 먼저 · requirements.txt 고침', file: 'good', edit: 'requirements.txt' },
    fourReadme: { label: '네 줄 · README.md 고침', file: 'four', edit: 'README.md' },
  };
  const INSTALL = 'RUN pip install -r requirements.txt   (실험에서는 8초 기다림으로 흉내)';
  const FILES = {
    bad: [['FROM python:3.13-slim', 'base'], ['WORKDIR /app', 'none'], ['COPY . /app', 'all'], [INSTALL, 'none']],
    good: [['FROM python:3.13-slim', 'base'], ['WORKDIR /app', 'none'], ['COPY requirements.txt /app/', 'req'], [INSTALL, 'none'], ['COPY . /app', 'all']],
    four: [['FROM python:3.13-slim', 'base'], ['WORKDIR /app', 'none'], ['COPY requirements.txt /app/', 'req'], [INSTALL, 'none'], ['COPY . /app', 'all'], ['RUN python -m compileall /app', 'none']],
  };
  const INPUT_TEXT = { base: '기반 이미지', none: '명령 글자', req: 'requirements.txt 내용', all: '빌드 컨텍스트 전체(app.py, requirements.txt, README.md …)' };
  const L_COLS = [col('n', '줄'), col('cmd', '명령'), col('input', '캐시 키의 입력'), col('result', '결과')];

  function cache(cfg) {
    const c = CACHE_CASES[cfg.case];
    const lines = FILES[c.file];
    const sql = lines.map((l) => l[0]);
    const rows = lines.map(([cmd, inp], k) => ({ vals: { n: k + 1, cmd, input: INPUT_TEXT[inp], result: '' } }));
    const steps = [];
    let rebuilt = 0;
    let broken = false;
    const touches = (inp) => inp === 'all' || (inp === 'req' && c.edit === 'requirements.txt');
    const step = (note, line, marks) => {
      for (const r of rows) { r.cls = r.vals.result === '새로 만듦' ? 'warn' : r.vals.result === 'CACHED' ? 'read' : ''; r.hot = []; r.tag = ''; }
      for (const [k, cls, hot] of marks || []) Object.assign(rows[k], { cls, hot: hot || [] });
      push(steps, { note, line, tables: [table(`Dockerfile.${c.file}`, '위에서부터 한 줄씩', L_COLS, rows)], tally: [['새로 만든 줄', rebuilt], ['CACHED', rows.filter((r) => r.vals.result === 'CACHED').length]] });
    };
    step(`지난번 빌드의 캐시가 있다. ${c.edit}만 고치고 다시 빌드한다.`, []);
    lines.forEach(([cmd, inp], k) => {
      let why;
      if (broken) { rows[k].vals.result = '새로 만듦'; rebuilt++; why = '위 레이어가 새로 만들어졌으므로 명령이 같아도 새로 만든다. 레이어는 바로 위 레이어 위에 쌓인 차이다.'; }
      else if (touches(inp)) { rows[k].vals.result = '새로 만듦'; rebuilt++; broken = true; why = `복사할 파일 내용에 바뀐 ${c.edit}가 들어 있어 캐시 키가 달라진다. 여기서 캐시가 깨진다.`; }
      else { rows[k].vals.result = 'CACHED'; why = inp === 'req' ? `requirements.txt 내용이 그대로라 캐시를 쓴다(${c.edit}는 이 줄의 입력이 아니다).` : '입력이 지난번과 같아 캐시를 쓴다.'; }
      step(`${k + 1}번 줄: ${why}`, [k], [[k, 'cur', ['result']]]);
    });
    return { steps, sql, ran: true, rebuilt };
  }

  // ---------- 장면 3: 메모리·CPU 제한 ----------
  // 메모리: python/memhog.py가 1초에 10MiB씩 잡고, --memory 64m에서 60MiB를 찍은 뒤 끝났다(results/2026-12-09T201550-docker-memhog.txt).
  // CPU: CFS 대역폭 제어를 주기 100ms, 할당량 = cpus × 100ms로 셈한다. 일은 CPU 1000ms(상한 없을 때 약 1초)로 둔다.
  const LIMIT_CASES = {
    mem64: { label: '메모리 64MiB', kind: 'mem' },
    cpu02: { label: 'CPU 0.2', kind: 'cpu', cpus: 0.2 },
    cpu05: { label: 'CPU 0.5', kind: 'cpu', cpus: 0.5 },
    cpu1: { label: 'CPU 1', kind: 'cpu', cpus: 1 },
  };
  const PERIOD = 100;
  const WORK = 1000;

  function cpuSim(cpus) {
    const quota = Math.round(cpus * PERIOD);
    let left = WORK;
    const periods = [];
    while (left > 0) {
      const ran = Math.min(quota, left);
      left -= ran;
      periods.push({ ran, throttled: left > 0 && ran === quota && quota < PERIOD });
    }
    const last = periods[periods.length - 1];
    const wall = (periods.length - 1) * PERIOD + last.ran;
    return { quota, periods, wall, cpu: WORK, throttledPeriods: periods.filter((p) => p.throttled).length };
  }

  function limits(cfg) {
    const c = LIMIT_CASES[cfg.case];
    const steps = [];
    if (c.kind === 'mem') {
      const sql = ['docker run --memory 64m --memory-swap 64m --restart always …', '# memhog.py', 'while True:', '    chunks.append(bytearray(10 * 1024 * 1024))', '    print(f"{len(chunks) * 10} MiB 잡음")', '    time.sleep(1)'];
      const G_COLS = [col('k', '항목'), col('v', '값')];
      const P_COLS = [col('proc', '프로세스'), col('state', '상태'), col('restarts', '재시작')];
      let used = 0; let restarts = 0; let state = '실행'; let exit = '-';
      const snap = (note, line, warn) => push(steps, {
        note, line,
        tables: [
          table('cgroup', 'memory.max', G_COLS, [{ vals: { k: '상한', v: '64MiB' } }, { vals: { k: '앱이 잡은 메모리', v: `${used}MiB` }, cls: warn ? 'warn' : '', hot: ['v'] }]),
          table('컨테이너', 'docker inspect', P_COLS, [{ vals: { proc: 'python memhog.py', state, restarts }, cls: state === '끝남' ? 'dropped' : 'cur' }]),
        ],
        tally: [['잡은 메모리', `${used}MiB`], ['종료 코드', exit], ['재시작', restarts]],
      });
      snap('상한 64MiB인 컨테이너에서 앱이 시작한다.', [0]);
      for (let s = 1; s <= 6; s++) { used = s * 10; snap(`${s}초: ${used}MiB를 잡고 로그를 찍는다.`, [3, 4]); }
      state = '끝남'; exit = 137;
      snap('7초째 10MiB를 더 잡으려 하자 상한 64MiB를 넘는다. 커널의 cgroup OOM 킬러가 python을 SIGKILL로 끝낸다. 앱은 막거나 정리할 수 없다. 종료 코드 137, OOMKilled.', [3], true);
      restarts = 1; used = 0; state = '실행';
      snap('--restart always(쿠버네티스는 restartPolicy: Always)라 다시 띄운다. 같은 코드라 다시 60MiB 뒤에 끝나고, 재시작이 되풀이된다(실측 45초에 6번). 쿠버네티스는 재시작 사이를 늘려 CrashLoopBackOff로 보인다.', [0]);
      return { steps, sql, ran: true };
    }
    const sim = cpuSim(c.cpus);
    const sql = [`docker run --cpus ${c.cpus} …   # cgroup v2 cpu.max = "${Math.round(sim.quota * 1000)} ${PERIOD * 1000}"`, '# cpuwork.py', 'for i in range(8_500_000):', '    x += i * i'];
    const T_COLS = [col('p', '주기'), col('ran', '실행(ms)'), col('stop', '멈춤(ms)'), col('state', '상태')];
    const rows = [];
    let cpuUsed = 0; let wall = 0; let thr = 0;
    const snap = (note, line) => push(steps, { note, line, tables: [table('100ms 주기', `할당량 ${sim.quota}ms`, T_COLS, rows.slice(-6))], tally: [['벽시계', `${wall}ms`], ['CPU 시간', `${cpuUsed}ms`], ['스로틀링된 주기', thr]] });
    snap(`CPU를 ${WORK}ms 써야 끝나는 계산이다. 상한 ${c.cpus}는 주기 ${PERIOD}ms마다 할당량 ${sim.quota}ms만 쓰게 한다.`, [0]);
    const show = sim.periods.length <= 4 ? sim.periods.map((_, k) => k) : [0, 1, 2, sim.periods.length - 1];
    sim.periods.forEach((p, k) => {
      cpuUsed += p.ran;
      wall = k * PERIOD + p.ran;
      if (p.throttled) { thr++; wall = (k + 1) * PERIOD; }
      for (const r of rows) { r.cls = 'read'; r.hot = []; }
      const stopMs = p.throttled ? PERIOD - p.ran : 0;
      rows.push({ vals: { p: k + 1, ran: p.ran, stop: stopMs, state: p.throttled ? '스로틀링' : k === sim.periods.length - 1 ? '끝남' : '실행' }, cls: p.throttled ? 'warn' : 'cur', hot: ['ran', 'stop'] });
      if (!show.includes(k)) return;
      let note;
      if (k === sim.periods.length - 1) note = `${k + 1}번째 주기에 남은 ${p.ran}ms를 쓰고 끝난다. 벽시계 ${wall}ms, CPU 시간 ${cpuUsed}ms(셈).` + (thr ? ' 일의 양은 같고 기다린 시간만 늘었다.' : ' 한 스레드는 한 코어 이상 쓰지 못하므로 상한 1에서는 멈추지 않는다.');
      else if (p.throttled) note = `${k + 1}번째 주기: ${p.ran}ms를 제 속도로 돌고 할당량을 다 써서, CPU가 놀고 있어도 다음 주기까지 ${stopMs}ms 멈춘다(스로틀링).` + (k === 2 && sim.periods.length > 4 ? ` 이렇게 ${sim.periods.length - 1}번 되풀이한다.` : '');
      else note = `${k + 1}번째 주기: ${p.ran}ms를 쓴다.`;
      snap(note, [2, 3]);
    });
    return { steps, sql, ran: true, wall: sim.wall, throttledPeriods: sim.throttledPeriods };
  }

  // ---------- 장면 4: 쿠버네티스의 검사와 종료 ----------
  // readiness·liveness는 k8s/ready.yaml, k8s/live.yaml(period 2초), 종료는 k8s/ignoreterm.yaml과 readyapp.py로 맥 kind에서 잰 것과 같은 흐름이다.
  const PROBE_CASES = {
    ready: { label: 'readiness probe 실패' },
    live: { label: 'liveness probe 실패' },
    termNone: { label: '종료: 처리 함수 없음' },
    termIgnore: { label: '종료: 받고 무시' },
    termGrace5: { label: '종료: --grace-period=5' },
  };
  const POD_COLS = [col('name', '파드'), col('ready', 'READY'), col('restarts', 'RESTARTS'), col('note', '컨테이너')];
  const EP_COLS = [col('addr', '서비스 web의 엔드포인트')];

  function probe(cfg) {
    const steps = [];
    const c = cfg.case;
    if (c === 'ready' || c === 'live') {
      const isReady = c === 'ready';
      const sql = isReady
        ? ['readinessProbe:', '  httpGet: { path: /ready, port: 8000 }', '  periodSeconds: 2', '  failureThreshold: 1', '# web-b 안에서: touch /tmp/down   → /ready가 503']
        : ['livenessProbe:', '  httpGet: { path: /ready, port: 8000 }', '  periodSeconds: 2', '  failureThreshold: 3', '# web-b 안에서: touch /tmp/down   → /ready가 503'];
      const pods = ['web-a', 'web-b', 'web-c'].map((n) => ({ name: n, ready: 'true', restarts: 0, note: '실행' }));
      const ep = ['web-a', 'web-b', 'web-c'];
      let fails = 0; let reqB = '받음';
      const snap = (note, line, marks) => {
        marks = marks || {};
        push(steps, {
          note, line,
          tables: [
            table('파드', 'kubectl get pods', POD_COLS, pods.map((p) => ({ vals: p, cls: marks[p.name] || (p.ready === 'false' ? 'warn' : ''), hot: marks[p.name] ? ['ready', 'restarts', 'note'] : [] }))),
            table('엔드포인트', '요청이 가는 곳', EP_COLS, ep.map((a) => ({ vals: { addr: a } }))),
          ],
          tally: [['검사 연속 실패', fails], ['web-b 재시작', pods[1].restarts], ['web-b로 가는 요청', reqB]],
        });
      };
      snap('파드 3개가 모두 준비되어 엔드포인트에 들어 있다. 요청은 셋에 나뉘어 간다.', [0]);
      pods[1].note = '/tmp/down 있음';
      snap('web-b 안에 /tmp/down을 만든다. 이제 web-b의 /ready는 503이다. 프로세스는 살아 있다.', [4], { 'web-b': 'cur' });
      fails = 1;
      if (isReady) {
        pods[1].ready = 'false'; ep.splice(1, 1); reqB = '0';
        snap('readiness probe가 한 번 실패하자(failureThreshold 1) web-b가 READY false가 되고 엔드포인트에서 빠진다. 요청은 web-a, web-c로만 간다(실측 4초 안, 30번 중 web-b 0번).', [0, 3], { 'web-b': 'warn' });
        snap('web-b는 지우지도 재시작하지도 않는다. RESTARTS 0, 컨테이너는 그대로 실행 중이다. readiness는 "요청을 보낼까"만 정한다.', [0]);
        pods[1].note = '실행'; pods[1].ready = 'true'; ep.splice(1, 0, 'web-b'); fails = 0; reqB = '받음';
        snap('/tmp/down을 지우면 다음 검사가 통과해 web-b가 엔드포인트에 돌아온다(실측 6초 안).', [1], { 'web-b': 'new' });
      } else {
        snap('liveness probe 첫 실패. 엔드포인트는 그대로라 web-b로도 요청이 간다(readiness가 없으므로).', [0], { 'web-b': 'warn' });
        fails = 3;
        snap('세 번 연속 실패(failureThreshold 3)해 kubelet이 컨테이너를 죽이기로 한다(Killing 이벤트, 실측 6초쯤). SIGTERM을 보내고 유예 시간을 기다린다.', [3], { 'web-b': 'warn' });
        pods[1].restarts = 1; pods[1].note = '새 컨테이너, /tmp/down 없음'; fails = 0;
        snap('같은 파드 안에서 컨테이너만 새로 시작한다. 파드 이름은 그대로, RESTARTS 1. 새 컨테이너는 이미지에서 시작하므로 /tmp/down이 사라져 다시 정상이다. liveness는 "다시 띄울까"를 정한다.', [0], { 'web-b': 'new' });
      }
      return { steps, sql, ran: true };
    }
    // 종료
    const grace = c === 'termGrace5' ? 5 : 30;
    const handler = c === 'termIgnore' ? '있음(무시만 찍음)' : '없음';
    const sql = c === 'termIgnore'
      ? ['signal.signal(signal.SIGTERM,', '    lambda *_: print("SIGTERM 받음, 무시", flush=True))', 'while True: time.sleep(1)', '# terminationGracePeriodSeconds: 30']
      : ['# readyapp.py: SIGTERM 처리 함수를 등록하지 않음', 'command: ["python", "-u", "/code/readyapp.py"]   # exec 형식, python이 PID 1', c === 'termGrace5' ? '# kubectl delete pod … --grace-period=5' : '# terminationGracePeriodSeconds: 30 (기본값)'];
    const K_COLS = [col('who', '프로세스'), col('pid', 'PID'), col('handler', 'SIGTERM 처리 함수'), col('state', '상태')];
    const rows = [
      { vals: { who: 'kubelet → containerd → shim', pid: '노드', handler: '-', state: '보냄' } },
      { vals: { who: c === 'termIgnore' ? 'python ignoreterm.py' : 'python readyapp.py', pid: '1 (컨테이너 안)', handler, state: '실행' } },
    ];
    let t = 0; let exit = '-'; let log = '없음';
    const snap = (note, line, marks) => {
      for (const r of rows) { r.cls = ''; r.hot = []; r.tag = ''; }
      for (const [k, cls, hot, tag, tagCls] of marks || []) Object.assign(rows[k], { cls, hot: hot || [], tag: tag || '', tagCls: tagCls || '' });
      push(steps, { note, line, tables: [table('프로세스', '부모는 컨테이너 밖', K_COLS, rows)], tally: [['지난 시간', `${t}초`], ['종료 코드', exit], ['로그', log]] });
    };
    rows[0].vals.state = '대기';
    snap('파드를 지운다. 컨테이너 프로세스의 부모는 컨테이너 밖 노드의 containerd-shim이다. 컨테이너는 자기 PID 이름공간을 가져서 그 안에서만 python의 번호가 1이다.', [1], [[1, 'cur', ['pid'], 'PID 1', 't-true']]);
    rows[0].vals.state = 'SIGTERM 보냄';
    if (c === 'termIgnore') {
      log = 'SIGTERM 받음, 무시';
      snap('kubelet이 SIGTERM을 보낸다. 처리 함수가 있으므로 PID 1에도 닿는다. 로그 "SIGTERM 받음, 무시"(실측 1초 뒤). 하지만 끝나지 않는다.', [0, 1], [[0, 'hit', ['state']], [1, 'warn', ['state'], '받음', 't-true']]);
    } else {
      snap('kubelet이 SIGTERM을 보낸다. python은 PID 1이고 처리 함수가 없어 커널이 SIGTERM을 버린다. 보통 프로세스였다면 기본 동작으로 바로 끝났을 것이다.', [0], [[0, 'hit', ['state']], [1, 'warn', ['handler'], '버려짐', 't-warn']]);
    }
    t = grace;
    snap(`유예 시간 ${grace}초(terminationGracePeriodSeconds${grace === 5 ? '를 --grace-period=5로 줄임' : ' 기본값'})를 기다린다. 앱은 계속 실행 중이다.`, [sql.length - 1], [[1, 'warn', ['state'], '기다림', 't-warn']]);
    rows[0].vals.state = 'SIGKILL 보냄'; rows[1].vals.state = '끝남'; exit = 137;
    snap(`${grace}초가 지나 SIGKILL을 보낸다. 막을 수 없어 끝난다. 종료 코드 137(= 128 + 9). 실측 delete 걸린 시간 ${c === 'termNone' ? '31.1' : c === 'termIgnore' ? '31.0' : '5.9'}초.`, [], [[0, 'hit', ['state']], [1, 'dropped', [], 'SIGKILL', 't-warn']]);
    return { steps, sql, ran: true, grace };
  }

  // ---------- 장면 목록 ----------
  const SCENES = {
    stop: { title: 'docker stop과 PID 1', choices: { case: STOP_CASES }, run: stop },
    cache: { title: '레이어 캐시', choices: { case: CACHE_CASES }, run: cache },
    limits: { title: '메모리·CPU 제한', choices: { case: LIMIT_CASES }, run: limits },
    probe: { title: '검사와 종료', choices: { case: PROBE_CASES }, run: probe },
  };

  function normalize(scene, cfg) {
    const out = {};
    for (const [k, opts] of Object.entries(SCENES[scene].choices)) out[k] = cfg && cfg[k] in opts ? cfg[k] : Object.keys(opts)[0];
    return out;
  }
  const simulateScene = (scene, cfg) => SCENES[scene].run(normalize(scene, cfg));

  return { VERSION, SCENES, normalize, simulate: simulateScene, cpuSim, PERIOD, WORK, STOP_CASES, r2 };
});
