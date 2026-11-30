# 묶음 ①: 고아 만들기. 부모가 1초 뒤 먼저 끝나고, 자식은 3초 일한 뒤 끝난다.
import os, time

pid = os.fork()
if pid == 0:
    print(f"child={os.getpid()} ppid_before={os.getppid()}", flush=True)
    time.sleep(3)
    print(f"child={os.getpid()} ppid_after={os.getppid()}", flush=True)
    os._exit(0)
else:
    print(f"parent={os.getpid()} exits", flush=True)
    time.sleep(1)
