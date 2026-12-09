"""1초마다 10MiB씩 메모리를 잡고 써서(페이지를 실제로 채움) 메모리 상한을 넘기는 프로그램."""
import sys
import time

chunks = []
for i in range(1, 1000):
    chunks.append(bytearray(10 * 1024 * 1024))  # bytearray는 0으로 채우므로 실제 메모리를 씀
    print(f"{i * 10} MiB 잡음", flush=True)
    time.sleep(1)
print("끝까지 옴", flush=True)
sys.exit(0)
