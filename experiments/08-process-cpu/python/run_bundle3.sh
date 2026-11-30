#!/bin/sh
# 컨테이너 안에서 실행한다. 표준 출력: JSON Lines, 표준 오류: 진행.
# 조건 3개: self(CPU 0), pair-same(둘 다 CPU 0), pair-two(CPU 0과 1에 둘을 걸 수 있게 0,1).
# 워밍업 1회(run 0) + 본 측정 3회, 회차마다 순서를 섞는다. 왕복 200,000번.
set -e
cd /lab/python
N=200000
for run in 0 1 2 3; do
  for c in $(printf "self\npair-same\npair-two\n" | shuf); do
    echo "run=$run cond=$c" >&2
    case $c in
      self) taskset -c 0 python pingpong.py self $N $run ;;
      pair-same) taskset -c 0 python pingpong.py pair $N $run ;;
      pair-two) taskset -c 0,1 python pingpong.py pair $N $run ;;
    esac
  done
done
