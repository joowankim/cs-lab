// 컨테이너 관계도의 장면별 글: 질문, 볼 것, 실험에서 잰 값, 근거, 복습 카드.
// 실험에서 잰 값은 experiments/20-containers-k8s/README.md의 결과에서 옮겼다(model.test.cjs가 원자료와 대조한다).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.K8sContent = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const README = 'https://github.com/joowankim/cs-lab/blob/main/experiments/20-containers-k8s/README.md';
  const ANKI = 'https://github.com/joowankim/cs-lab/blob/main/anki/20-containers-k8s.md';
  const r = (anchor, text) => ({ href: `${README}#${anchor}`, text });
  const card = (id) => ({ href: `${ANKI}#${id}`, text: id });

  const SCENES = {
    stop: {
      questions: [
        'SIGTERM 처리 함수가 있는 python 서버를 CMD python app.py로 띄우면 docker stop에 몇 초가 걸리고 종료 코드는 무엇인가? exec 형식이면?',
        '같은 sh가 PID 1이 아닐 때는 SIGTERM에 바로 끝난다. PID 1일 때만 무시되는 까닭은?',
        'JSON 꼴인 ENTRYPOINT ["./start.sh"]나 CMD ["sh","-c","python app.py"]는 어느 쪽 결과가 나오는가? 한 줄로 어떻게 고치는가?',
      ],
      observe: [
        '결과를 가르는 것은 Dockerfile을 JSON 꼴로 썼는지가 아니라 PID 1이 누구인가다.',
        'PID 이름공간의 PID 1에는 처리 함수를 등록하지 않은 시그널을 커널이 전하지 않는다. 그래서 셸이 PID 1이면 SIGTERM이 버려지고 10초 뒤 SIGKILL(137)로 끝난다.',
        '셸의 exec 내장 명령은 자식을 만들지 않고 셸 프로세스를 python으로 바꾼다. python이 PID 1이 된다.',
        'tini(--init)는 SIGTERM을 바로 아래 자식 하나에만 전한다. 그 자식이 셸이면 셸만 끝나고, PID 1이 끝나면 커널이 나머지를 SIGKILL로 끝낸다(143, 요청 끊김).',
      ],
      measured: [
        'shell 형식: 10.19~10.21초, 137, 로그 없음 (2026-12-08, 클라우드 리눅스 6.18.44, Docker 29.9.3, Python 3.13)',
        'exec 형식: 요청 없음 0.55~0.59초 / 3초 요청 2.64~2.69초, 0, 로그 있음',
        'shell + --init: 0.17~0.25초, 143, 로그 없음, 3초 요청은 RemoteDisconnected',
        'exec + --init: 0.54~0.63초 / 2.65~2.66초, 0, 로그 있음',
        'start.sh 끝 줄 python app.py: 10.16~10.24초, 137 / exec python app.py: 0.54~0.59초 / 2.67~2.71초, 0',
        'sh -c "python app.py": 10.18~10.23초, 137 / sh -c "exec python app.py": 0.56~0.63초 / 2.64~2.66초, 0',
      ],
      evidence: [r('docker-stop과-pid-1', 'docker stop과 PID 1 (실측 기록)'), r('사람의-답', '사람의 답')],
      cards: ['20-001', '20-002', '20-003', '20-004', '20-005'].map(card),
    },
    cache: {
      questions: [
        '소스 전체를 먼저 복사하고 설치하는 Dockerfile에서 app.py만 고치면 설치 줄은 캐시로 건너뛰는가?',
        '패키지 목록을 먼저 복사한 Dockerfile에서 requirements.txt에 한 줄을 더하면 설치 줄은?',
        '㉠ COPY requirements.txt ㉡ 설치 ㉢ COPY . ㉣ compileall에서 README.md만 고치면 어느 줄을 다시 만드는가?',
      ],
      observe: [
        '줄마다 명령과 입력이 지난번과 같은지 본다. COPY의 입력은 복사하는 파일의 내용이다. 명령 글자가 같아도 입력이 바뀌면 다시 만든다.',
        '한 줄이 새로 만들어지면 그 아래 줄은 모두 새로 만든다. 레이어는 바로 위 레이어 위에 쌓인 차이다.',
        '자주 바뀌는 소스와 드물게 바뀌는 패키지 목록을 갈라, 목록을 먼저 복사해 설치하면 소스를 고쳐도 설치를 건너뛴다.',
        '이미지에 필요 없는 파일은 .dockerignore로 빌드 컨텍스트에서 빼면 COPY .의 캐시가 깨지지 않는다(자료).',
      ],
      measured: [
        '소스 먼저: 처음 9.51초, 그대로 다시 0.22초, app.py 고침 8.43초(설치 다시) (2026-12-08, 설치는 8초 기다림으로 흉내)',
        '목록 먼저: 처음 9.57초, 그대로 다시 0.31초, app.py 고침 0.26초(설치 CACHED), requirements.txt 고침 8.50초(설치 다시)',
        '네 줄: 처음 10.82초, README.md 고침 0.76초(㉠㉡ CACHED, ㉢㉣ 다시) (2026-12-09)',
      ],
      evidence: [r('레이어-캐시', '레이어 캐시 (실측 기록)'), r('사람의-답', '사람의 답')],
      cards: ['20-006', '20-007', '20-008', '20-009'].map(card),
    },
    limits: {
      questions: [
        '메모리 상한 64MiB인 컨테이너가 1초에 10MiB씩 잡으면 누가 언제 끝내고, 다시 띄우게 해 두면 그 뒤 어떻게 되는가?',
        '상한 없이 약 1초 걸리는 계산을 --cpus 0.2로 돌리면 벽시계 시간과 CPU 시간은? 죽는가?',
        'CPU 상한은 CPU를 느리게 도는 것인가, 아니면 다른 규칙으로 늦추는가? 라운드 로빈과 다른 점은?',
      ],
      observe: [
        '메모리 상한을 넘으면 커널의 cgroup OOM 킬러가 SIGKILL을 보낸다. 앱은 정리할 수 없다(137, OOMKilled). 재시작이 되풀이되면 쿠버네티스에서 CrashLoopBackOff로 보인다.',
        'CPU 상한은 끝내지 않고 늦춘다. CFS 대역폭 제어가 주기(period) 100ms마다 할당량(quota)만 쓰게 하고, 다 쓰면 다음 주기까지 멈춘다(스로틀링).',
        '도는 동안은 제 속도다. 할당량은 CPU가 놀고 있어도 기다리게 한다(work-conserving이 아님). 라운드 로빈은 다른 일이 없으면 계속 돈다.',
        '한 스레드는 한 코어 이상 쓰지 못하므로 상한 1에서는 멈추지 않는다.',
      ],
      measured: [
        '메모리 64MiB: 60MiB를 찍은 뒤 끝남, oom=true, 137, dmesg "Memory cgroup out of memory", --restart always로 45초에 재시작 6번 (2026-12-09, 클라우드 Docker)',
        'CPU 상한 없음: 벽시계 0.74~1.10초, CPU 0.74~1.10초',
        'CPU 1: 벽시계 0.83~1.43초 / CPU 0.5: 벽시계 1.57~2.07초, CPU 0.80~1.04초',
        'CPU 0.2: 벽시계 4.26~5.92초, CPU 0.86~1.20초',
        '관계도의 벽시계는 CPU 1000ms 일을 주기 100ms로 나눈 셈이다(0.2 → 4920ms, 0.5 → 1950ms).',
      ],
      evidence: [r('메모리-제한', '메모리 제한 (실측 기록)'), r('cpu-제한', 'CPU 제한 (실측 기록)'), r('사람의-답', '사람의 답')],
      cards: ['20-010', '20-011', '20-012', '20-013', '20-014', '20-015'].map(card),
    },
    probe: {
      questions: [
        '파드 3개 중 web-b의 readiness probe만 실패하면 web-b는 지워지는가? 요청은 어디로 가는가?',
        '같은 상황을 liveness probe로 바꾸면? 파드 이름과 컨테이너 안에 만든 파일은 어떻게 되는가?',
        'exec 형식으로 python이 PID 1인데 지우는 데 30초를 꽉 채웠다. 부모 프로세스가 따로 있어서 시그널이 안 닿은 것인가?',
      ],
      observe: [
        'readiness는 "요청을 보낼까"를 정한다. 실패하면 엔드포인트에서 빠질 뿐 재시작하지 않는다.',
        'liveness는 "다시 띄울까"를 정한다. 실패가 이어지면 같은 파드 안에서 컨테이너만 새로 시작한다(RESTARTS + 1, 컨테이너 안 파일은 사라짐).',
        '종료할 때 kubelet은 PID 1에 SIGTERM을 보내고 terminationGracePeriodSeconds(기본 30초)를 기다린 뒤 SIGKILL을 보낸다.',
        '부모는 컨테이너 밖(노드의 containerd-shim)에 있다. 시그널은 보내졌고, 처리 함수 없는 PID 1이라 커널이 버렸다. docker stop의 10초와 같은 규칙이다.',
      ],
      measured: [
        'readiness: 4초 안에 READY false, 엔드포인트에서 빠짐, 30번 중 web-b 0번, RESTARTS 0, 되돌리면 6초 안에 복귀 (2026-12-09, 맥 kind v0.33.0, 노드 v1.37.0)',
        'liveness: 6초쯤 Killing, 약 30초 뒤 같은 이름으로 재시작(RESTARTS 1), /tmp/down 사라짐, 엔드포인트 그대로',
        '이전 종료 상태: exitCode 137, startedAt 11:38:20Z, finishedAt 11:38:56Z',
        'kubectl delete pod: 처리 함수 없음 31.1초, 받고 무시 31.0초(로그 "SIGTERM 받음, 무시"), --grace-period=5 5.9초',
      ],
      evidence: [r('준비-상태-검사와-활성-상태-검사', '검사 (실측 기록)'), r('종료-유예-시간', '종료 유예 시간 (실측 기록)'), r('사람의-답', '사람의 답')],
      cards: ['20-016', '20-017', '20-018', '20-019', '20-020'].map(card),
    },
  };
  return { SCENES };
});
