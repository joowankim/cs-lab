#!/bin/sh
# 컨테이너 안에서 실행한다. 표준 출력: JSON Lines(시간), 표준 오류: 진행과 strace 요약.
# 1) 10MB 파일을 버퍼 크기 6개로 복사: 워밍업 1회(run 0) + 본 측정 3회, 회차마다 순서를 바꾼다.
# 2) strace -c: 1MB 파일로 버퍼 1B와 64KB의 시스템 콜 수(strace 자체가 느려 작은 파일로 센다).
set -e
cd /lab/python
head -c 10485760 /dev/urandom > /tmp/src10m
head -c 1048576 /dev/urandom > /tmp/src1m
SIZES="1 16 256 4096 65536 1048576"
for run in 0 1 2 3; do
  order=$(for s in $SIZES; do echo $s; done | shuf)
  for s in $order; do
    echo "run=$run buf=$s" >&2
    python copy_bench.py /tmp/src10m /tmp/dst $s $run
    cmp -s /tmp/src10m /tmp/dst || { echo "cmp failed buf=$s" >&2; exit 1; }
  done
done
for s in 1 65536; do
  echo "== strace -c buf=$s (1MB) ==" >&2
  strace -f -c -e trace=read,write python copy_bench.py /tmp/src1m /tmp/dst $s 9 > /dev/null
done
