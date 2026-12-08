# 20 컨테이너와 K8s 실패 재현

컨테이너가 끝날 때 시그널이 어디로 가는지, 이미지 레이어 캐시가 언제 깨지는지를 직접 재고, 쿠버네티스에서 자주 보는 실패(메모리 초과 종료, CPU 제한, 준비 상태 검사, 시그널 무시)를 작은 클러스터에서 재현한다.

**상태: 진행 중.** 2026-12-08에 묶음 ①의 시그널을 마치고 레이어 캐시를 시작했다. 다음에 이어 갈 곳은 [맨 아래](#다음에-이어-갈-곳).

## 다룰 범위

| 묶음 | 볼 것 | 상태 |
|---|---|---|
| ① 컨테이너 | `docker stop`과 PID 1(shell 형식·exec 형식·`--init`·시작 스크립트·`exec`) | 끝남 |
| ① 컨테이너 | 이미지 레이어 캐시(줄 순서와 캐시가 깨지는 곳) | 진행 중 |
| ① 컨테이너 | 맥의 Docker가 리눅스 VM 위에서 돈다는 것 확인(`docker run alpine uname -r`) | 예정 |
| ② 쿠버네티스 | kind 클러스터에서 메모리 제한 초과 종료(OOMKilled), CPU 제한과 스로틀링, 준비 상태 검사(readiness probe)와 Endpoints, SIGTERM을 무시하는 앱 | 예정 |

2026-12-08 사람이 ①②부터 하기로 골랐다. SIGTERM 처리 코드(`python/app.py`)는 에이전트가 준비했다(사람이 "준비해 줘"를 고름).

## 환경

클라우드 컨테이너(4코어 Xeon, 리눅스 커널 6.18.44, Ubuntu 24.04), Docker 29.9.3. 기반 이미지는 Docker Hub 요청 제한 때문에 `mirror.gcr.io/library/python:3.13-slim`(Python 3.13.18, `/bin/sh`는 dash 0.5.12). 자세한 값은 `results/*-env.txt`.

## 코드

- `python/app.py`: 8000번 포트 HTTP 서버. `GET /work?s=N`은 N초 걸린다. SIGTERM을 받으면 "shutting down"을 찍고, 처리 중인 요청을 마친 뒤 "bye"를 찍고 끝난다.
- `python/stop_bench.py`: 변형마다 컨테이너를 띄우고 `docker stop`까지 걸린 시간, 종료 코드, 로그, `docker top`을 JSONL로 적는다. 처리 중인 요청 0개/1개(3초짜리)를 섞어 조건마다 4번(워밍업 1 + 3).
  `BASE=mirror.gcr.io/library/python:3.13-slim python3 python/stop_bench.py --runs 3 --variants shell,exec > results/<시각>-python-stop.jsonl`
- `python/signal_trace.py`: `docker kill --signal TERM`만 보내고 6초 동안 0.5초마다 프로세스 목록과 로그를 찍는다.
- `python/non_pid1_sh.sh`: PID 1이 아닌 sh와 PID 1인 sh가 SIGTERM에 어떻게 다른지 본다.
- `docker/Dockerfile.<변형>`: shell, exec, script(`start.sh`를 ENTRYPOINT로), script-exec(`start.sh` 끝을 `exec python app.py`로), shc(`CMD ["sh","-c","python app.py"]`), shc-exec(`CMD ["sh","-c","exec python app.py"]`). 변형 이름 끝의 `-init`은 `docker run --init`.
- `cache/`: 레이어 캐시. `Dockerfile.bad`(소스 전체를 먼저 복사)와 `Dockerfile.good`(패키지 목록을 먼저 복사해 설치), `cache_bench.sh bad|good`. 이 환경은 빌드 중 PyPI에 닿지 못해 `pip install` 자리에 8초 기다리는 단계를 넣었다.

## 측정 결과

### docker stop과 PID 1 (처리 중인 요청 없음 / 3초 요청 하나)

| 변형 | PID 1 | 걸린 시간 | 종료 코드 | "shutting down" | 3초 요청 | 원자료 |
|---|---|---|---|---|---|---|
| shell `CMD python app.py` | `/bin/sh -c` | 10.19~10.21초 | 137 | 없음 | 200(3초 뒤) | 193132-python-stop |
| exec `CMD ["python","app.py"]` | python | 0.55~0.60초 / 2.64~2.69초 | 0 | 있음 | 200 | 193132-python-stop |
| shell + `--init` | tini → sh → python | 0.17~0.25초 | 143 | 없음 | 끊김(RemoteDisconnected) | 200635-python-stop-init |
| exec + `--init` | tini → python | 0.51~0.63초 / 2.65~2.71초 | 0 | 있음 | 200 | 201624-python-stop-exec-init |
| `ENTRYPOINT ["./start.sh"]`, 끝 줄 `python app.py` | `/bin/sh ./start.sh` | 10.18~10.22초 | 137 | 없음 | 200 | 202222-python-stop-script |
| 위와 같고 끝 줄 `exec python app.py` | python | 0.53~0.59초 / 2.67~2.71초 | 0 | 있음 | 200 | 203744-python-stop-script-exec |
| `CMD ["sh","-c","python app.py"]` | `sh -c` | 10.18~10.23초 | 137 | 없음 | 200 | 204036-python-stop-shc |
| `CMD ["sh","-c","exec python app.py"]` | python | 0.56~0.63초 / 2.64~2.70초 | 0 | 있음 | 200 | 205047-python-stop-shc-exec |

정리: 결과를 가르는 것은 Dockerfile을 JSON 꼴로 적었는지가 아니라 **PID 1이 누구인가**다. PID 1은 처리 함수를 등록하지 않은 시그널을 커널이 전하지 않으므로 sh가 PID 1이면 SIGTERM은 무시되고, 10초 뒤 Docker가 PID 1에 SIGKILL을 보낸다(137 = 128 + 9). PID 1이 죽으면 커널이 같은 PID 네임스페이스의 나머지를 SIGKILL로 끝낸다. `--init`의 tini는 SIGTERM을 바로 아래 자식(sh)에게만 전하므로, sh가 끝나면 tini도 143(= 128 + 15)으로 끝나고 python은 강제 종료된다. 셸의 `exec`는 자식을 새로 만들지 않고 셸 프로세스를 python으로 바꾸므로 PID 1이 python이 된다.

### 레이어 캐시 (`results/2026-12-08T205509-cache.txt`, `205918-cache-reqedit.txt`)

| Dockerfile | 처음 | 그대로 다시 | app.py 한 줄 고침 | requirements.txt 한 줄 더함 |
|---|---|---|---|---|
| 소스 전체 먼저 복사(`COPY .` → 설치) | 9.51초 | 0.22초 | 8.43초(설치 다시) | 재지 않음 |
| 패키지 목록 먼저(`COPY requirements.txt` → 설치 → `COPY .`) | 9.57초 | 0.31초 | 0.26초(설치 CACHED) | 8.50초(설치 다시) |

빌드 캐시는 줄마다 명령과 입력(COPY는 복사하는 파일 내용)이 지난번과 같은지 보고, 한 줄이 새로 만들어지면 그 아래 줄은 모두 새로 만든다.

## 시작 전·진행 중 기록 (사람의 답)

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

## 다음에 이어 갈 곳

1. 레이어 캐시 규칙을 떠올려 답하기부터 다시 한다(2026-12-08에 두 번 연속 "명령 글자가 같으면 캐시"로 답함).
2. 맥에서 `docker run --rm alpine uname -r`로 Docker가 리눅스 VM 위에서 도는지 확인한다.
3. 묶음 ②: 맥에서 kind 클러스터로 OOMKilled(메모리 제한 64Mi), CPU 제한 0.2, readiness probe, SIGTERM을 무시하는 앱.
