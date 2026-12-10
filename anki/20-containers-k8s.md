# 20 컨테이너와 K8s 실패 재현 — 복습 카드

2026-12-08~09의 실험과 문답을 바탕으로 만든 카드 20개다. `docker stop`·레이어 캐시·메모리·CPU 측정은 클라우드 리눅스 컨테이너(커널 6.18.44, Docker 29.9.3, Python 3.13)에서, 맥 커널 확인과 쿠버네티스 항목은 사람의 맥(Docker Desktop의 리눅스 VM 커널 6.10.14-linuxkit, kind v0.33.0, 노드 v1.37.0)에서 잰 값이다. 재지 않고 문서로만 확인한 내용은 "자료"로, 셈만 한 값은 "셈"으로 그 자리에 표시한다. 각 카드의 앞면·뒷면을 나중에 Anki로 옮긴다.

뒷면은 에이전트가 정리한 복습용 답이며, 사람의 독립적인 답변 기록이 아니다. 사람의 실제 예상과 답은 [실험 README의 "사람의 답"][answers]에 남겼다.

우선 복습할 카드는 **20-003, 20-004, 20-008, 20-009, 20-012, 20-014, 20-016, 20-017, 20-019**이다. 진행 중에 틀리거나 반쯤 맞힌 것들이다. 셸이 PID 1이 되는 경우(시작 스크립트, `sh -c`), 캐시가 "명령 글자"가 아니라 입력 파일 내용으로 갈리는 것, 메모리 초과를 누가 끝내고 그 뒤 어떻게 되는지, CPU 제한이 속도를 줄이는 게 아니라 주기마다 멈추게 하는 것, readiness와 liveness의 차이, 처리 함수 없는 PID 1이 유예 시간을 꽉 채우는 까닭을 다룬다.

## docker stop과 PID 1

### 20-001

**앞면:** `docker stop`은 컨테이너의 어느 프로세스에 무엇을 보내고, 끝나지 않으면 몇 초 뒤 무엇을 보내는가? 종료 코드 143과 137은 각각 무엇을 뜻하는가?

**뒷면:** 컨테이너의 PID 1에 SIGTERM을 보내고, 기본 10초 안에 끝나지 않으면 SIGKILL을 보낸다. 시그널로 끝난 프로세스의 종료 코드는 128 + 시그널 번호라서 143 = 128 + 15(SIGTERM), 137 = 128 + 9(SIGKILL)다. 앱이 SIGTERM을 처리해 스스로 끝나면 0이다.

**근거:** [docker stop과 PID 1][stop]

### 20-002

**앞면:** SIGTERM 처리 함수가 있는 python 서버를 `CMD python app.py`(shell 형식)로 띄우면 `docker stop`에 약 10초가 걸리고 137로 끝나며 "shutting down" 로그가 없다. `CMD ["python", "app.py"]`(exec 형식)로 바꾸면 0.6초, 0으로 끝난다. 무엇이 갈랐는가?

**뒷면:** PID 1이 누구인가가 갈랐다. shell 형식은 `/bin/sh -c "python app.py"`로 실행되어 sh가 PID 1, python은 그 자식이 된다(데비안 dash는 마지막 명령을 exec하지 않음). SIGTERM은 PID 1인 sh에만 가고, sh는 SIGTERM 처리 함수가 없는 PID 1이라 커널이 시그널을 버린다. python은 SIGTERM을 받지 못하고 10초 뒤 SIGKILL로 끝난다. exec 형식은 python이 PID 1이고 처리 함수를 등록했으므로 바로 받는다.

**근거:** [docker stop과 PID 1][stop]

### 20-003

**앞면:** 리눅스에서 PID 1은 어떤 시그널을 커널이 전하지 않는가? 같은 sh가 PID 1이 아닐 때는 SIGTERM에 바로 끝났는데, PID 1일 때만 무시된 까닭은?

**뒷면:** PID 이름공간(PID namespace)의 PID 1(init)에는 그 프로세스가 처리 함수를 등록하지 않은 시그널을 커널이 전하지 않는다. 보통 프로세스라면 SIGTERM의 기본 동작이 "끝남"이지만, init이 실수로 죽지 않게 PID 1에는 기본 동작을 적용하지 않는 것이다(자료: pid_namespaces(7)). SIGKILL과 SIGSTOP은 처리 함수를 등록할 수 없어 같은 이름공간 안에서 보내면 무시되지만, 바깥(부모 이름공간)에서 보낸 SIGKILL은 받는다. 그래서 Docker의 10초 뒤 SIGKILL로 끝난다. 실험에서 PID 1이 아닌 sh는 0.2초 안에 끝났고, 두 sh 모두 SIGTERM 처리 함수가 없었다(SigCgt 같은 값).

**근거:** [docker stop과 PID 1][stop]

### 20-004

**앞면:** `ENTRYPOINT ["./start.sh"]`(JSON 꼴)이고 `start.sh`의 마지막 줄이 `python app.py`다. `docker stop` 결과는? 한 줄만 고쳐 0.6초, 0으로 끝나게 하려면?

**뒷면:** 10초, 137, 로그 없음이다. JSON 꼴이어도 스크립트 첫 줄의 셔뱅(`#!/bin/sh`) 때문에 `/bin/sh ./start.sh`가 PID 1이 되고 python은 그 자식이다. 마지막 줄을 `exec python app.py`로 바꾸면 셸의 `exec` 내장 명령이 자식을 만들지 않고 셸 프로세스 자체를 python으로 바꿔, python이 PID 1이 된다. 실측 0.54~0.59초, 0, 로그 있음. `CMD ["sh","-c","python app.py"]`도 같은 이유로 10초가 걸리고, `"exec python app.py"`로 고친다.

**근거:** [docker stop과 PID 1][stop]

### 20-005

**앞면:** shell 형식 그대로 `docker run --init`을 붙이면(PID 1이 tini) "shutting down" 로그가 찍히는가? 처리 중이던 3초 요청은 어떻게 되는가?

**뒷면:** 안 찍힌다. tini는 SIGTERM을 처리 함수로 받아 바로 아래 자식(sh)에게 전한다. sh는 PID 1이 아니므로 SIGTERM의 기본 동작대로 바로 끝나고, 자식이 끝나면 tini도 143으로 끝난다. PID 1이 끝나면 커널이 같은 이름공간의 나머지(python)를 SIGKILL로 끝내므로, python은 SIGTERM을 받지 못하고 처리 중인 요청은 끊긴다(실측 0.17~0.25초, RemoteDisconnected). `--init`과 exec 형식을 함께 쓰면 python이 tini의 바로 아래 자식이 되어 로그가 찍히고 요청도 마친다.

**근거:** [docker stop과 PID 1][stop]

## 레이어 캐시

### 20-006

**앞면:** Docker 빌드 캐시는 한 줄의 캐시를 쓸지 무엇으로 정하는가? 한 줄이 새로 만들어지면 그 아래 줄은 어떻게 되는가?

**뒷면:** 줄마다 명령과 그 입력이 지난번과 같은지 본다. `RUN`은 명령 글자, `COPY`·`ADD`는 복사하는 파일의 내용(체크섬)이 입력이다. 레이어는 바로 위 레이어 위에 쌓인 차이라서, 한 줄이 새로 만들어지면 그 아래 줄은 명령이 같아도 모두 새로 만든다.

**근거:** [레이어 캐시][cache]

### 20-007

**앞면:** `COPY . /app` 다음 줄이 `RUN pip install -r requirements.txt`다. `app.py`만 한 줄 고쳐 다시 빌드하면 설치 줄은 캐시로 건너뛰는가? 어떻게 줄 순서를 바꾸면 되는가?

**뒷면:** 다시 실행된다. 빌드 컨텍스트의 `app.py`가 바뀌어 `COPY .` 레이어가 새로 만들어졌고, 그 아래 설치 줄도 다시 만든다(실측 9.51초 → app.py 고침 8.43초). `COPY requirements.txt` → 설치 → `COPY .` 순서로 두면 app.py를 고쳐도 설치 줄은 CACHED다(0.26초).

**근거:** [레이어 캐시][cache]

### 20-008

**앞면:** 패키지 목록을 먼저 복사한 Dockerfile(`COPY requirements.txt` → `RUN pip install` → `COPY .`)에서 `requirements.txt`에 한 줄을 더하면 설치 줄은 캐시로 건너뛰는가?

**뒷면:** 다시 실행된다(실측 8.50초). `COPY requirements.txt`의 입력 파일 내용이 바뀌어 그 레이어가 새로 만들어지고, 아래 설치 줄도 다시 만든다. 설치 명령의 글자가 같아도 캐시는 위 레이어가 같을 때만 쓴다. 패키지 목록을 먼저 복사하는 까닭은 자주 바뀌는 소스와 드물게 바뀌는 목록을 갈라, 목록이 그대로일 때만 설치를 건너뛰게 하는 것이다.

**근거:** [레이어 캐시][cache]

### 20-009

**앞면:** ㉠ `COPY requirements.txt` ㉡ `RUN pip install` ㉢ `COPY .` ㉣ `RUN python -m compileall .` 순서의 Dockerfile에서 `README.md`만 고치면 어느 줄을 다시 만드는가? 빌드 시간을 줄이려면 README를 어떻게 하는가?

**뒷면:** ㉢㉣이다. README.md도 빌드 컨텍스트에 있어 `COPY .`의 입력이 바뀌고, 그 아래 ㉣도 다시 만든다. ㉠㉡은 CACHED(실측 10.82초 → 0.76초). 이미지에 필요 없는 파일은 `.dockerignore`에 넣으면 `COPY .`의 입력에서 빠져 캐시가 깨지지 않는다(자료).

**근거:** [레이어 캐시][cache]

## 컨테이너와 커널

### 20-010

**앞면:** 맥(Darwin 커널)에서 `docker run --rm alpine uname -r`을 치면 무엇이 나오는가? 왜 그런가?

**뒷면:** 맥과 다른 리눅스 커널 버전이 나온다(실측 맥 Darwin 25.6.0, 컨테이너 6.10.14-linuxkit). 컨테이너는 가상 머신이 아니라 호스트 커널을 함께 쓰는 프로세스이고, 리눅스 컨테이너는 리눅스 커널이 필요하다. 맥의 Docker Desktop은 작은 리눅스 가상 머신(LinuxKit)을 띄우고 그 안에서 컨테이너를 돌리므로, 그 VM의 커널이 보인다. 리눅스 호스트에서는 호스트와 컨테이너의 `uname -r`이 같다.

**근거:** [맥의 Docker와 리눅스 VM][mac]

## 메모리와 CPU 제한

### 20-011

**앞면:** 메모리 상한 64MiB인 컨테이너의 앱이 1초에 10MiB씩 메모리를 잡는다. 누가 언제 끝내고, 종료 코드와 표시는 무엇인가?

**뒷면:** 상한에 닿으면 커널의 cgroup OOM 킬러가 그 cgroup 안의 프로세스를 SIGKILL로 끝낸다. 앱은 막을 수도 정리할 수도 없다. 종료 코드 137, Docker는 `OOMKilled=true`, 쿠버네티스는 Reason `OOMKilled`로 보인다. 실측에서 60MiB를 찍은 뒤 끝났고, dmesg에 "Memory cgroup out of memory: Killed process … (python)"가 남았다.

**근거:** [메모리 제한][mem]

### 20-012

**앞면:** 20-011의 앱을 다시 띄우게 해 두면(Docker `--restart always`, 쿠버네티스 `restartPolicy: Always`) 그 뒤 어떻게 되는가? 쿠버네티스에서는 무엇으로 보이는가?

**뒷면:** 다시 떠서 같은 일을 되풀이한다. 실측 45초 동안 6번 재시작했다. 쿠버네티스는 재시작 사이 기다림을 10초부터 두 배씩 늘려 최대 5분까지 두고, 그동안 상태가 CrashLoopBackOff로 보인다(자료, 재지 않음). 상한을 올리거나 메모리 쓰임을 고쳐야 끝난다. 경보를 사용량에만 걸면, 상한에 닿는 순간 경보보다 먼저 끝나고 재시작이 반복될 수 있다.

**근거:** [메모리 제한][mem]

### 20-013

**앞면:** CPU 상한 없이 약 1초 걸리는 계산을 `--cpus 0.2`로 돌리면 벽시계 시간과 CPU 시간은 각각 어떻게 되는가? 죽는가?

**뒷면:** 벽시계 시간은 약 5배(실측 4.26~5.92초), CPU 시간은 그대로(0.86~1.20초)다. 죽지 않는다. 일의 양은 같고 기다린 시간만 는다. 메모리 상한과 달리 CPU 상한은 넘는다고 끝내지 않고 늦춘다.

**근거:** [CPU 제한][cpu]

### 20-014

**앞면:** `--cpus 0.2`는 CPU를 5분의 1 속도로 돌게 하는 것인가? 실제로 어떤 규칙으로 늦추는가? 라운드 로빈과 무엇이 다른가?

**뒷면:** 속도를 줄이는 게 아니다. CFS 대역폭 제어(CFS bandwidth control)가 주기(period) 100ms마다 할당량(quota) 20ms만 쓰게 한다(cgroup v2 `cpu.max` = `20000 100000`). 20ms를 다 쓰면 다음 주기까지 멈춘다. 이것이 스로틀링(throttling)이고, 도는 20ms 동안은 제 속도다. 라운드 로빈은 기다리는 다른 일이 없으면 계속 돌지만, 할당량은 CPU가 놀고 있어도 기다리게 한다(work-conserving이 아님). 실험의 4코어 환경에서 다른 일이 없는데도 5배가 걸린 것이 근거다.

**근거:** [CPU 제한][cpu]

### 20-015

**앞면:** 컨테이너의 API 응답이 가끔 100ms 가까이 튀는데 CPU 사용률 평균은 상한보다 낮다. CPU 상한과 관련해 무엇을 의심하고 어디를 보는가?

**뒷면:** 짧은 구간에 몰린 일이 주기의 할당량을 다 써서 다음 주기까지 멈추는 스로틀링을 의심한다. 평균 사용률은 주기 안의 몰림을 가린다. cgroup의 `cpu.stat`에서 `nr_throttled`, `throttled_usec`(쿠버네티스는 cAdvisor의 `container_cpu_cfs_throttled_periods_total`)를 본다(자료, 재지 않음). 상한을 올리거나 상한을 빼고 요청(requests)만 두는 방법이 있다.

**근거:** [CPU 제한][cpu]

## 쿠버네티스 검사와 종료

### 20-016

**앞면:** 파드 3개(web-a, web-b, web-c)가 서비스 뒤에 있다. web-b의 readiness probe만 실패하기 시작하면 web-b는 어떻게 되고, 서비스로 온 요청은 어디로 가는가?

**뒷면:** web-b는 지워지지도 재시작되지도 않는다(RESTARTS 0). READY가 false가 되고 서비스의 엔드포인트(Endpoints)에서 빠져 요청은 web-a, web-c로만 간다. 검사가 다시 통과하면 엔드포인트에 돌아온다. 실측: 4초 안에 빠지고 30번 요청 중 web-b 0번, 되돌리자 6초 안에 복귀.

**근거:** [준비 상태 검사와 활성 상태 검사][probe]

### 20-017

**앞면:** 같은 상황에서 검사를 liveness probe(failureThreshold 3)로 바꾸면 web-b에 무슨 일이 생기는가? 파드 이름과 컨테이너 안에 만든 파일은?

**뒷면:** kubelet이 컨테이너를 재시작한다. 파드는 지우지 않으므로 이름이 그대로이고 RESTARTS가 1 늘어난다. 새 컨테이너는 이미지에서 새로 시작하므로 컨테이너 안에 만든 `/tmp/down`은 사라진다. readiness probe가 없으면 재시작 중에도 엔드포인트에서 빠지지 않는다(실측: 엔드포인트 3개 그대로). readiness는 "요청을 보낼까", liveness는 "다시 띄울까"를 정한다.

**근거:** [준비 상태 검사와 활성 상태 검사][probe]

### 20-018

**앞면:** 파드를 지우거나 liveness로 재시작할 때 kubelet은 컨테이너에 무엇을 보내고, 얼마나 기다린 뒤 SIGKILL을 보내는가? 그 시간은 어디서 정하는가?

**뒷면:** 컨테이너의 PID 1에 SIGTERM을 보내고, `terminationGracePeriodSeconds`(기본 30초) 동안 기다린 뒤 끝나지 않으면 SIGKILL을 보낸다. 파드 명세에서 정하고, `kubectl delete pod --grace-period=5`처럼 지울 때 줄일 수 있다(실측 5.9초). preStop 훅이 있으면 SIGTERM 전에 실행되고, 그 시간도 유예 시간 안에 든다(자료).

**근거:** [종료 유예 시간][term]

### 20-019

**앞면:** exec 형식으로 python이 PID 1인데, SIGTERM 처리 함수가 없는 앱을 지우는 데 31초가 걸리고 이전 종료 코드는 137이었다. 컨테이너 프로세스를 실행하는 부모가 따로 있어서 시그널이 안 닿은 것인가?

**뒷면:** 시그널은 보내졌다. 부모는 컨테이너 밖에 있다(노드의 containerd-shim). 컨테이너는 자기 PID 이름공간을 가져서 그 안에서만 python의 번호가 1로 보인다. python이 PID 1이고 SIGTERM 처리 함수가 없으므로 커널이 SIGTERM을 버리고, 유예 시간 30초가 지나 SIGKILL로 끝났다(137). 처리 함수를 등록한 앱(무시만 함)은 로그에 "SIGTERM 받음, 무시"가 찍혀 시그널이 닿았다는 것을 보였다. 고치려면 앱에 SIGTERM 처리 함수를 넣어 정리하고 끝내거나, tini 같은 init을 PID 1에 둔다.

**근거:** [종료 유예 시간][term]

### 20-020

**앞면:** 롤링 배포로 파드가 바뀔 때, 처리 중인 긴 요청(스트리밍 등)이 끊기지 않게 하려면 앱과 매니페스트에서 각각 무엇을 갖추는가?

**뒷면:** 앱: PID 1이 SIGTERM을 받도록(exec 형식, 셸의 `exec`, 또는 init) 하고, 받으면 새 요청을 받지 않고 처리 중인 요청을 마친 뒤 끝내는 처리 함수를 둔다. 매니페스트: readiness probe로 준비되지 않은 파드에 요청을 보내지 않게 하고, `terminationGracePeriodSeconds`를 가장 긴 요청보다 길게 둔다. 엔드포인트에서 빠지는 것과 SIGTERM이 동시에 일어나 잠깐 요청이 더 올 수 있어, preStop에 짧게 기다리는 훅을 두기도 한다(자료, 실험 20 묶음 ④에서 잴 수 있음).

**근거:** [종료 유예 시간][term], [준비 상태 검사와 활성 상태 검사][probe]

[answers]: ../experiments/20-containers-k8s/README.md#사람의-답
[stop]: ../experiments/20-containers-k8s/README.md#docker-stop과-pid-1
[cache]: ../experiments/20-containers-k8s/README.md#레이어-캐시
[mac]: ../experiments/20-containers-k8s/README.md#맥의-docker와-리눅스-vm
[mem]: ../experiments/20-containers-k8s/README.md#메모리-제한
[cpu]: ../experiments/20-containers-k8s/README.md#cpu-제한
[probe]: ../experiments/20-containers-k8s/README.md#준비-상태-검사와-활성-상태-검사
[term]: ../experiments/20-containers-k8s/README.md#종료-유예-시간
