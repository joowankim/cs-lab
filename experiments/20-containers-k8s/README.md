# 20 컨테이너와 K8s 실패 재현

컨테이너가 끝날 때 시그널이 어디로 가는지, 이미지 레이어 캐시가 언제 깨지는지를 직접 재고, 쿠버네티스에서 자주 보는 실패(메모리 초과 종료, CPU 제한, 준비 상태 검사, 시그널 무시)를 작은 클러스터에서 재현한다.

**상태: 묶음 ①② 끝남(2026-12-09).** 7개 항목(시그널, 레이어 캐시, 맥 커널, 메모리 제한, CPU 제한, 준비·활성 상태 검사, 종료 유예 시간)을 모두 쟀다. 복습 화면은 [컨테이너 관계도](https://joowankim.github.io/cs-lab/20-containers-k8s/), 복습 카드는 [anki/20-containers-k8s.md](../../anki/20-containers-k8s.md).

## 다룰 범위

| 묶음 | 볼 것 | 상태 |
|---|---|---|
| ① 컨테이너 | `docker stop`과 PID 1(shell 형식·exec 형식·`--init`·시작 스크립트·`exec`) | 끝남 |
| ① 컨테이너 | 이미지 레이어 캐시(줄 순서와 캐시가 깨지는 곳) | 끝남 |
| ① 컨테이너 | 맥의 Docker가 리눅스 VM 위에서 돈다는 것 확인(`docker run alpine uname -r`) | 끝남 |
| ② 쿠버네티스 | kind 클러스터에서 메모리 제한 초과 종료(OOMKilled), CPU 제한과 스로틀링, 준비 상태 검사(readiness probe)와 Endpoints, 활성 상태 검사(liveness probe), 종료 유예 시간과 SIGTERM을 무시하는 앱 | 끝남 |

2026-12-08 사람이 ①②부터 하기로 골랐다. SIGTERM 처리 코드(`python/app.py`)는 에이전트가 준비했다(사람이 "준비해 줘"를 고름).

## 환경

클라우드 컨테이너(4코어 Xeon, 리눅스 커널 6.18.44, Ubuntu 24.04), Docker 29.9.3. 기반 이미지는 Docker Hub 요청 제한 때문에 `mirror.gcr.io/library/python:3.13-slim`(Python 3.13.18, `/bin/sh`는 dash 0.5.12). 자세한 값은 `results/*-env.txt`.

쿠버네티스 항목은 사람의 맥에서 kind v0.33.0 클러스터(노드 v1.37.0, Docker Desktop의 리눅스 VM 커널 6.10.14-linuxkit, arm64)로 쟀다. 클라우드 컨테이너에서는 kind의 kubelet이 `oom_score_adj`와 rlimit을 쓰지 못해 컨트롤 플레인이 뜨지 않았다. 그래서 메모리·CPU 제한은 같은 커널 기능(cgroup)을 쓰는 `docker run --memory`, `--cpus`로 클라우드에서 쟀다.

## 코드

- `python/app.py`: 8000번 포트 HTTP 서버. `GET /work?s=N`은 N초 걸린다. SIGTERM을 받으면 "shutting down"을 찍고, 처리 중인 요청을 마친 뒤 "bye"를 찍고 끝난다.
- `python/stop_bench.py`: 변형마다 컨테이너를 띄우고 `docker stop`까지 걸린 시간, 종료 코드, 로그, `docker top`을 JSONL로 적는다. 처리 중인 요청 0개/1개(3초짜리)를 섞어 조건마다 4번(워밍업 1 + 3).
  `BASE=mirror.gcr.io/library/python:3.13-slim python3 python/stop_bench.py --runs 3 --variants shell,exec > results/<시각>-python-stop.jsonl`
- `python/signal_trace.py`: `docker kill --signal TERM`만 보내고 6초 동안 0.5초마다 프로세스 목록과 로그를 찍는다.
- `python/non_pid1_sh.sh`: PID 1이 아닌 sh와 PID 1인 sh가 SIGTERM에 어떻게 다른지 본다.
- `docker/Dockerfile.<변형>`: shell, exec, script(`start.sh`를 ENTRYPOINT로), script-exec(`start.sh` 끝을 `exec python app.py`로), shc(`CMD ["sh","-c","python app.py"]`), shc-exec(`CMD ["sh","-c","exec python app.py"]`). 변형 이름 끝의 `-init`은 `docker run --init`.
- `cache/`: 레이어 캐시. `Dockerfile.bad`(소스 전체를 먼저 복사)와 `Dockerfile.good`(패키지 목록을 먼저 복사해 설치), `cache_bench.sh bad|good`. 이 환경은 빌드 중 PyPI에 닿지 못해 `pip install` 자리에 8초 기다리는 단계를 넣었다. `Dockerfile.four`는 ㉠ `COPY requirements.txt` ㉡ 설치 ㉢ `COPY .` ㉣ `RUN python -m compileall` 네 줄.
- `python/memhog.py`: 1초에 10MiB씩 메모리를 잡는다.
- `python/cpuwork.py`: 850만 번 도는 계산, 벽시계 시간(wall_s)과 CPU 시간(cpu_s)을 찍는다.
- `python/readyapp.py`: `GET /ready`는 `/tmp/down` 파일이 있으면 503. SIGTERM 처리 함수가 없다.
- `python/ignoreterm.py`: SIGTERM 처리 함수가 "SIGTERM 받음, 무시"만 찍고 끝나지 않는다.
- `k8s/ready.yaml`(Deployment `web` 3개 + readiness probe, period 2초, failureThreshold 1, Service `web`), `k8s/live.yaml`(`web-live`, liveness probe, failureThreshold 3), `k8s/ignoreterm.yaml`(Pod `stubborn`). 앱 코드는 ConfigMap으로 넣는다.

## 측정 결과

### docker stop과 PID 1

처리 중인 요청 없음 / 3초 요청 하나일 때. 걸린 시간은 워밍업을 뺀 본 측정 3번의 최솟값~최댓값이다(2026-12-10에 원자료로 다시 세어 고침).

| 변형 | PID 1 | 걸린 시간 | 종료 코드 | "shutting down" | 3초 요청 | 원자료 |
|---|---|---|---|---|---|---|
| shell `CMD python app.py` | `/bin/sh -c` | 10.19~10.21초 | 137 | 없음 | 200(3초 뒤) | 193132-python-stop |
| exec `CMD ["python","app.py"]` | python | 0.55~0.59초 / 2.64~2.69초 | 0 | 있음 | 200 | 193132-python-stop |
| shell + `--init` | tini → sh → python | 0.17~0.25초 | 143 | 없음 | 끊김(RemoteDisconnected) | 200635-python-stop-init |
| exec + `--init` | tini → python | 0.54~0.63초 / 2.65~2.66초 | 0 | 있음 | 200 | 201624-python-stop-exec-init |
| `ENTRYPOINT ["./start.sh"]`, 끝 줄 `python app.py` | `/bin/sh ./start.sh` | 10.16~10.24초 | 137 | 없음 | 200 | 202222-python-stop-script |
| 위와 같고 끝 줄 `exec python app.py` | python | 0.54~0.59초 / 2.67~2.71초 | 0 | 있음 | 200 | 203744-python-stop-script-exec |
| `CMD ["sh","-c","python app.py"]` | `sh -c` | 10.18~10.23초 | 137 | 없음 | 200 | 204036-python-stop-shc |
| `CMD ["sh","-c","exec python app.py"]` | python | 0.56~0.63초 / 2.64~2.66초 | 0 | 있음 | 200 | 205047-python-stop-shc-exec |

정리: 결과를 가르는 것은 Dockerfile을 JSON 꼴로 적었는지가 아니라 **PID 1이 누구인가**다. PID 1은 처리 함수를 등록하지 않은 시그널을 커널이 전하지 않으므로 sh가 PID 1이면 SIGTERM은 무시되고, 10초 뒤 Docker가 PID 1에 SIGKILL을 보낸다(137 = 128 + 9). PID 1이 죽으면 커널이 같은 PID 네임스페이스의 나머지를 SIGKILL로 끝낸다. `--init`의 tini는 SIGTERM을 바로 아래 자식(sh)에게만 전하므로, sh가 끝나면 tini도 143(= 128 + 15)으로 끝나고 python은 강제 종료된다. 셸의 `exec`는 자식을 새로 만들지 않고 셸 프로세스를 python으로 바꾸므로 PID 1이 python이 된다.

### 레이어 캐시

원자료 `results/2026-12-08T205509-cache.txt`, `205918-cache-reqedit.txt`.

| Dockerfile | 처음 | 그대로 다시 | app.py 한 줄 고침 | requirements.txt 한 줄 더함 |
|---|---|---|---|---|
| 소스 전체 먼저 복사(`COPY .` → 설치) | 9.51초 | 0.22초 | 8.43초(설치 다시) | 재지 않음 |
| 패키지 목록 먼저(`COPY requirements.txt` → 설치 → `COPY .`) | 9.57초 | 0.31초 | 0.26초(설치 CACHED) | 8.50초(설치 다시) |

빌드 캐시는 줄마다 명령과 입력(COPY는 복사하는 파일 내용)이 지난번과 같은지 보고, 한 줄이 새로 만들어지면 그 아래 줄은 모두 새로 만든다.

`Dockerfile.four`에서 README.md만 고치면 ㉢㉣만 다시 만들고 ㉠㉡은 CACHED: 처음 10.82초 → 0.76초(`results/2026-12-09T195029-cache-readme.txt`).

### 맥의 Docker와 리눅스 VM

원자료 `results/2026-12-09T195700-mac-kernel.txt`.

맥 `uname -a`는 Darwin 25.6.0(arm64), 같은 맥에서 `docker run --rm alpine uname -a`는 Linux 6.10.14-linuxkit(aarch64). 컨테이너는 호스트 커널을 함께 쓰므로, 맥에서는 Docker Desktop이 띄운 리눅스 가상 머신의 커널을 쓴다.

### 메모리 제한

원자료 `results/2026-12-09T201550-docker-memhog.txt`.

`--memory 64m`에 1초에 10MiB씩 잡으면 60MiB를 찍은 뒤 커널의 cgroup OOM 킬러가 SIGKILL로 끝낸다(종료 코드 137, `OOMKilled=true`, dmesg "Memory cgroup out of memory: Killed process … (python)"). `--restart always`면 다시 떠서 45초 동안 6번 재시작했다. 쿠버네티스에서는 같은 일이 OOMKilled와 CrashLoopBackOff(재시작 간격이 10초부터 두 배씩, 최대 5분, 문서 기준·재지 않음)로 보인다.

### CPU 제한

원자료 `results/2026-12-09T201859-docker-cpu.txt`.

| `--cpus` | 벽시계 시간 | CPU 시간 |
|---|---|---|
| 없음 | 0.74~1.10초 | 0.74~1.10초 |
| 1 | 0.83~1.43초 | 0.82~1.43초 |
| 0.5 | 1.57~2.07초 | 0.80~1.04초 |
| 0.2 | 4.26~5.92초 | 0.86~1.20초 |

일의 양(CPU 시간)은 그대로이고 기다린 시간만 늘었다. CFS 대역폭 제어(CFS bandwidth control)가 주기(period) 100ms마다 할당량(quota) 20ms만 쓰게 하고, 다 쓰면 CPU가 놀고 있어도 다음 주기까지 멈춘다(스로틀링, throttling). 죽지는 않는다.

### 준비 상태 검사와 활성 상태 검사

맥 kind, 원자료 `results/2026-12-09T203339-k8s-readiness.txt`, `203820-k8s-liveness.txt`.

| 파드 B에 `touch /tmp/down`(`/ready`가 503) | readiness probe | liveness probe |
|---|---|---|
| 몇 초 뒤 | 4초 안에 READY false | 6초쯤 Killing(3번 실패) |
| 서비스 엔드포인트 | B가 빠짐(30번 중 0번 받음) | 그대로 |
| 재시작 | 없음(RESTARTS 0) | 같은 파드 이름으로 컨테이너만 재시작(RESTARTS 1), `/tmp/down`은 사라짐 |
| 되돌리면 | 6초 안에 다시 엔드포인트에 들어감 | 해당 없음 |

### 종료 유예 시간

맥 kind, 원자료 `results/2026-12-09T204306-k8s-termination.txt`.

| 앱 | `kubectl delete pod` 걸린 시간 | 로그 |
|---|---|---|
| readyapp(처리 함수 없음, exec 형식으로 PID 1) | 31.1초 | 없음 |
| stubborn(처리 함수가 "무시"만 찍음) | 31.0초 | `SIGTERM 받음, 무시` |
| readyapp, `--grace-period=5` | 5.9초 | 없음 |

liveness로 재시작된 컨테이너의 이전 종료 상태도 exitCode 137, Killing에서 끝날 때까지 30초였다. kubelet이 SIGTERM을 보내고 `terminationGracePeriodSeconds`(기본 30초)를 기다린 뒤 SIGKILL을 보낸다. 처리 함수가 없는 PID 1은 커널이 SIGTERM을 전하지 않으므로 묶음 ①의 `docker stop`(10초)과 같은 일이 30초로 일어난다. 컨테이너 프로세스의 부모는 컨테이너 밖의 containerd-shim이고, PID 이름공간 안에서만 번호가 1로 보인다.

## 사람의 답

사람이 고른 답과 쓴 말은 원문 그대로 적는다. 판정은 에이전트가 측정으로 확인했다.

| 물음 | 사람의 답 | 판정 |
|---|---|---|
| shell 형식 `CMD python app.py`에 `docker stop`, 무엇이 SIGTERM을 받나 | "전혀 모르겠어. 그냥 커맨드 실행과 exec 형식으로 실행하는게 차이가 있어?" | 설명을 들음 |
| 시그널이 어디에 전달되고 어떤 순서로 끝나나 | "순서의 차이는 있어도 둘 다 전달될거라 생각해. PID 1 > PID 7 순서로. 그리고 왜인지는 모르지만 PID 7 > PID 1 순서로 종료될 거 같아." | 틀림(sh만 받고 무시) |
| 10초 동안 무슨 일이 있었나 | "PID 1에 전달되어서 해당 프로세스를 종료하려 했지만 이미 실행중인 PID 7이 있어서 종료하지 못하고 (누군가) SIGKILL을 PID 7에 보내서 해당 프로세스가 종료될 때까지 PID 1이 대기하고 있던 것으로 추측하고 있어" | 틀림 |
| `--init`을 붙이면 "shutting down"이 찍히나 | "안 찍힘" | 맞음 |
| `--init`을 유지하며 python이 우아하게 끝나게 할 한 줄 | "`CMD [\"python\", \"app.py\"]` 위와 같이 바꿔서 프로세스가 shell이 아닌 python을 실행하게 만들어야 해." | 맞음(힌트 뒤) |
| `start.sh`(끝 줄 `python app.py`)를 ENTRYPOINT로 | "1초 안, 0, 로그 있음" | 틀림(10초, 137) |
| `start.sh` 끝 줄을 `exec python app.py`로 | "1초 안, 0, 로그 있음" | 맞음 |
| `CMD ["sh","-c","python app.py"]` | "1초 안, 0, 로그 있음 이라고 생각해. … SIGTERM은 sh를 실행하는 PID 1로 전달되어 무시되다가 10초 후 커널이 SIGKILL을 python을 실행하는 프로세스로 보내서 프로세스가 137 코드와 함께 종료될거야." | 이유는 맞고 첫 줄 결과는 반대. SIGKILL을 보내는 것은 Docker |
| `CMD ["sh","-c","exec python app.py"]` | "1초 안, 0, 로그 있음" | 맞음 |
| 소스 먼저 복사한 Dockerfile에서 app.py만 고치면 설치 줄은 | "캐시로 건너뜀" | 틀림(다시 실행) |
| 패키지 목록 먼저 복사한 Dockerfile에서 requirements.txt를 고치면 설치 줄은 | "캐시로 건너뜀" | 틀림(다시 실행) |
| bad 순서에서 app.py만 고쳤는데 설치 줄이 다시 실행된 이유(12-09) | "`/app` 디렉토리의 컨텐츠가 바뀌면서 `COPY . /app` 레이어가 갱신되었고, 그 위에 쌓이는 레이어는 그 갱신된 레이어에 맞춰 갱신되어야 하기 때문에 `RUN pip install -r requirements.txt` 레이어도 새로 빌드되어야만 했어." | 맞음(전날 설명을 본 뒤) |
| ㉠~㉣ 중 README.md만 고치면 다시 만드는 줄 | "㉢㉣" | 맞음 |
| 맥에서 `docker run --rm alpine uname -r` | "맥과 다른 리눅스 버전" | 맞음 |
| 64MiB 상한에 1초에 10MiB씩 잡으면 | "OOM이 발생하고 끝날거라 생각해." | 반쯤(누가 끝내는지, 다시 뜨는지 빠짐) |
| 상한 없이 약 1초 걸리는 계산을 `--cpus 0.2`로 | "cpu를 1 미만으로도 설정할 수 있구나. 1미만으로 설정하면 cpu의 연산 성능이 그만큼 비례해서 줄어드는건가? 그러면 약 5초가 될텐데. 그렇게 될 수가 있나? 여전히 cpu는 하나의 프로세스가 계속 쓸 수 있으니까 그냥 약 1초로 비슷할거 같기도 하고." | 반쯤(5초는 맞음, 이유는 속도가 줄어서가 아니라 주기마다 멈춤) |
| 파드 3개 중 B의 readiness probe만 실패하면 | "지워지고 새 파드가 뜸" | 틀림(살아 있고 엔드포인트에서만 빠짐) |
| 같은 상황을 liveness probe로 | "살아 있고 요청만 안 감" | 틀림(컨테이너 재시작) |
| python이 PID 1인데 끝나는 데 30초를 꽉 채운 이유 | "30초가 걸렸다는건 kubelet이 보낸 SIGTERM을 PID 1이 전달받지 못하다가 kubelet이 SIGKILL을 보내서 꺼졌다고 생각해. 그렇다면 kubelet이 보낸 SIGTERM을 PID 1이 전달받지 못한 이유는 뭘까? 그걸 모르겠어. …" | 반쯤(SIGKILL은 맞음, 이유는 처리 함수 없는 PID 1) |

## 꺼내 쓸 장면

2026-12-10 사람이 고른 장면: 에이전트로 개발할 때 CI 소요시간이 필요 이상으로 길어지면, 테스트만이 아니라 이미지 빌드의 줄 순서(레이어 캐시)도 본다.

## 남은 것

- 묶음 ③ 이후(정해 두지 않음). CrashLoopBackOff의 재시작 간격은 문서 값만 적었고 재지 않았다.
