# 묶음 ②: 같은 파일을 버퍼 크기만 바꿔 os.read/os.write로 복사하고 시간을 잰다.
# 사용: python copy_bench.py SRC DST BUF RUN  → 결과 JSON 한 줄을 표준 출력에 쓴다.
import json, os, platform, resource, sys, time

src, dst, buf, run = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
size = os.path.getsize(src)

r0 = resource.getrusage(resource.RUSAGE_SELF)
t0 = time.perf_counter()
fi = os.open(src, os.O_RDONLY)
fo = os.open(dst, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)
reads = writes = copied = 0
while True:
    b = os.read(fi, buf)
    reads += 1
    if not b:
        break
    os.write(fo, b)
    writes += 1
    copied += len(b)
os.close(fi); os.close(fo)
t1 = time.perf_counter()
r1 = resource.getrusage(resource.RUSAGE_SELF)

print(json.dumps({
    "lang": "python", "runtime": sys.version.split()[0], "variant": platform.release(),
    "model": "os.read/os.write", "workers": 1, "task": "copy", "size": size,
    "params": {"buf": buf}, "run": run,
    "wall_s": round(t1 - t0, 6),
    "user_s": round(r1.ru_utime - r0.ru_utime, 6), "sys_s": round(r1.ru_stime - r0.ru_stime, 6),
    "reads": reads, "writes": writes,
    "check": copied == size,
}), flush=True)
