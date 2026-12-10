#!/bin/sh
# 측정 환경을 적는다: sh python/env.sh > results/<시각>-env.txt
echo "time: $(date '+%Y-%m-%dT%H:%M:%S%z')"
echo "commit: $(git rev-parse --short HEAD) dirty=$(git status --porcelain | wc -l | tr -d ' ')"
sw_vers 2>/dev/null
echo "chip: $(sysctl -n machdep.cpu.brand_string 2>/dev/null) gpu_cores: $(system_profiler SPDisplaysDataType 2>/dev/null | awk -F': ' '/Total Number of Cores/{print $2; exit}')"
echo "mem_bytes: $(sysctl -n hw.memsize 2>/dev/null)"
pmset -g batt 2>/dev/null | head -2
python --version
python -c "import vllm, sys; print('vllm', vllm.__version__)" 2>/dev/null
python -c "import vllm_metal; print('vllm_metal', getattr(vllm_metal, '__version__', '?'))" 2>/dev/null
