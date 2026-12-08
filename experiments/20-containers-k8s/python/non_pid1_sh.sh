#!/bin/sh
# 묶음 ①: 같은 sh가 PID 1일 때와 아닐 때 SIGTERM에 어떻게 반응하는지 견준다. 호스트에서 실행한다.
#   IMAGE=python:3.13-slim sh python/non_pid1_sh.sh > results/<시각>-non-pid1-sh.txt
IMAGE=${IMAGE:-python:3.13-slim}
sig() { grep -E "SigIgn|SigCgt" /proc/$1/status 2>/dev/null || echo "(호스트 /proc를 볼 수 없음: 맥이면 생략)"; }
docker rm -f e20-np1 >/dev/null 2>&1
docker run -d --name e20-np1 "$IMAGE" sleep 300 >/dev/null
docker exec -d e20-np1 sh -c 'sleep 100; echo done'
sleep 1
echo "== 보내기 전 (PID PPID STAT COMMAND, 호스트 쪽 번호) =="
docker top e20-np1 -o pid,ppid,stat,args
P1=$(docker inspect -f '{{.State.Pid}}' e20-np1)
SH=$(docker top e20-np1 -o pid,args | awk '/sh -c sleep 100/{print $1}')
echo "PID 1(sleep 300)의 호스트 번호: $P1, PID 1 아닌 sh의 호스트 번호: $SH"
echo "== PID 1 아닌 sh가 잡는 시그널 =="; sig $SH
echo "== $(date +%T.%N | cut -c1-12) SIGTERM을 PID 1 아닌 sh에 보냄 =="
docker exec e20-np1 python -c "import os,signal; [os.kill(int(p), signal.SIGTERM) for p in os.listdir('/proc') if p.isdigit() and open(f'/proc/{p}/cmdline','rb').read().startswith(b'sh\0-c\0sleep 100')]"
for t in 0.2 1; do sleep $t; echo "-- 보낸 뒤 약 ${t}초 더"; docker top e20-np1 -o pid,ppid,stat,args; done
docker rm -f e20-np1 >/dev/null
echo
echo "== 견줄 것: PID 1인 sh (e20-app:shell) =="
docker rm -f e20-p1 >/dev/null 2>&1
docker run -d --name e20-p1 e20-app:shell >/dev/null; sleep 1
docker top e20-p1 -o pid,ppid,stat,args
echo "== PID 1인 sh가 잡는 시그널 =="; sig $(docker inspect -f '{{.State.Pid}}' e20-p1)
docker rm -f e20-p1 >/dev/null
