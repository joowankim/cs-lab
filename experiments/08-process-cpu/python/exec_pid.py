# 묶음 ①: exec 뒤에도 PID가 같은지 본다.
import os

print(f"before exec pid={os.getpid()}", flush=True)
os.execvp("sh", ["sh", "-c", 'echo "after exec pid=$$"; ps -o pid,ppid,stat,cmd -p $$'])
