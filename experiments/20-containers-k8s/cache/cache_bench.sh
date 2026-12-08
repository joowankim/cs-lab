#!/bin/sh
# 레이어 캐시: 같은 빌드를 두 번(그대로 / app.py 한 줄 고침) 하고 걸린 시간과 CACHED 줄을 적는다.
# 쓰는 법: BASE=<기반 이미지> sh cache_bench.sh bad|good
set -e
v=$1
B=${BASE:-python:3.13-slim}
cp ../python/app.py app.py
build() { s=$(date +%s.%N); docker build --progress=plain --build-arg BASE=$B -f Dockerfile.$v -t e20-cache:$v . > /tmp/cache-$v-$1.log 2>&1; e=$(date +%s.%N); printf '%s %s wall_s=%.2f ' "$v" "$1" "$(echo "$e - $s" | bc)"; grep -E '^#[0-9]+ \[[0-9]/[0-9]\]|CACHED' /tmp/cache-$v-$1.log | grep -oE '\[[0-9]/[0-9]\] [A-Z]+[^#]*|CACHED' | tr '\n' ' '; echo; }
docker builder prune -af > /dev/null
build first
build same
echo "# 고친 줄 $(date +%s)" >> app.py
build edited
rm -f app.py
