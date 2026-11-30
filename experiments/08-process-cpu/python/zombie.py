# 묶음 ①: 좀비 만들기. 부모 쪽 (가)(나)는 사람이 썼다(2026-11-24). print는 에이전트가 더했다.
import os, time

pid = os.fork()
if pid == 0:          # 자식
    time.sleep(1)
    os._exit(3)       # 종료 상태 3으로 끝남
else:                 # 부모
    print(f"parent={os.getpid()} child={pid}", flush=True)
    # (가) 자식을 30초 동안 좀비로 남겨 두기
    time.sleep(30)
    # (나) 그다음 자식을 거두고 종료 상태 출력
    pid, status = os.waitpid(pid, 0)
    print(f"reaped child={pid} exitcode={os.waitstatus_to_exitcode(status)}", flush=True)
