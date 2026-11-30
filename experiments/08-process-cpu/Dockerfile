# 08 실험용 리눅스 컨테이너. ps 상태 글자, /proc, strace를 맥이 아닌 리눅스에서 보려고 쓴다.
FROM python:3.14-slim
RUN apt-get update && apt-get install -y --no-install-recommends procps strace sysstat && rm -rf /var/lib/apt/lists/*
WORKDIR /lab
