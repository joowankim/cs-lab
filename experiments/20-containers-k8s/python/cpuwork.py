"""CPU만 쓰는 계산을 정해진 횟수만큼 돌리고 걸린 벽시계 시간과 CPU 시간을 찍는다."""
import sys
import time

n = int(sys.argv[1]) if len(sys.argv) > 1 else 8_500_000
w0, c0 = time.perf_counter(), time.process_time()
x = 0
for i in range(n):
    x += i * i
w1, c1 = time.perf_counter(), time.process_time()
print(f"wall_s={w1 - w0:.2f} cpu_s={c1 - c0:.2f}")
