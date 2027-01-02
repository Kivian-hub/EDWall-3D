"""First start in a fresh Windows terminal, using the public password prompts."""
import os
from pathlib import Path
import re
import sys
import threading
from winpty import PtyProcess

kit = Path(sys.argv[1]).resolve()
process = PtyProcess.spawn("cmd.exe /d /c Start.cmd --no-browser", cwd=str(kit),
                           dimensions=(40, 180))
timer = threading.Timer(45, lambda: process.close(force=True))
timer.start()
def wait_for(pattern):
    output = ""
    while not re.search(pattern, output):
        output += process.read(512)
        if len(output) > 12000:
            raise RuntimeError("No matching setup prompt")
try:
    wait_for(r"Password:")
    process.write(os.environ["TRAINING_PASS"] + "\r")
    wait_for(r"(?:Confirm|Repeat) password:")
    process.write(os.environ["TRAINING_PASS"] + "\r")
    wait_for(r"http://127\.0\.0\.1:\d+")
    print("New local reader set up using the interactive prompts")
    process.write("\x03")
finally:
    timer.cancel()
    process.close(force=True)
