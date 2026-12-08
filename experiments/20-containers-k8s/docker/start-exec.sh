#!/bin/sh
# 하나 더(변형 문제 2): 마지막 줄을 exec로 바꿔 python이 PID 1을 이어받게 한다
echo "starting with APP_ENV=${APP_ENV:-dev}"
exec python app.py  # exec: 셸 프로세스를 python으로 바꿔 PID 1을 넘긴다
