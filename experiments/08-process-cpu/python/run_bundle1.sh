#!/bin/sh
# 컨테이너 안에서 실행한다. 각 장면 뒤 ps로 상태를 찍는다.
cd /lab/python
echo "== 1 zombie =="
python zombie.py &
sleep 3; ps -o pid,ppid,stat,cmd --ppid $! -p $!
wait
echo "== 2 orphan =="
python orphan.py
sleep 0.5; echo "-- 0.5s after parent exit"; ps -eo pid,ppid,stat,cmd | grep -E "orphan|PID" | grep -v grep
sleep 3; echo "-- after child exit"; ps -eo pid,ppid,stat,cmd | grep -E "orphan|defunct|PID" | grep -v grep
echo "== 3 exec =="
python exec_pid.py
echo "== 4 states S R T Z =="
sleep 60 & S=$!
python -c "while True: pass" & R=$!
sleep 60 & T=$!; kill -STOP $T
python -c "import os,time; os.fork()==0 and os._exit(0); time.sleep(60)" & Z=$!
sleep 1; ps -o pid,ppid,stat,cmd -p $S,$R,$T,$Z --ppid $Z
kill -9 $S $R $T $Z 2>/dev/null; kill -CONT $T 2>/dev/null; wait 2>/dev/null
echo "== 5 PID 1 =="
ps -o pid,ppid,stat,cmd -p 1
