"""SIGTERM을 받으면 "SIGTERM 받음, 무시"만 찍고 계속 도는 프로그램. PID 1로 띄운다(exec 형식)."""
import signal
import time


def on_term(signum, frame):
    print(f"{time.strftime('%H:%M:%S')} SIGTERM 받음, 무시", flush=True)


signal.signal(signal.SIGTERM, on_term)  # 처리 함수를 등록하므로 PID 1이어도 커널이 전달한다
print(f"{time.strftime('%H:%M:%S')} 시작", flush=True)
while True:
    time.sleep(1)
