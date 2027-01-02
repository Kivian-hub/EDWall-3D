"""Open a loopback workspace using only the packaged interpreter and official CLI."""
from pathlib import Path
import json
import os
import re
import subprocess
import sys

module = "PRODUCT"
base = Path(__file__).resolve().parent
data = Path(os.environ["LOCALAPPDATA"]) / "EDWall" / module / "Training"
if module == "Hub":
    data = base / "app" / ".local" / "Training"
data.mkdir(parents=True, exist_ok=True)
db = str(data / "workspace.sqlite3")
python = [sys.executable, "-X", "utf8", "-B", "-u", "-m"]
if module == "Audit":
    python += ["tectum.audit.web", "--db", db, "--project", "North", "--scope", "Local", "--sample-data"]
    account = ["account"]
elif module == "Hub":
    python += ["server", "--database", db]
    account = ["add-user"]
else:
    python += ["handover.server_local"]

if module != "Handover":
    marker = data / "reader.ready"
    if not marker.exists() or not Path(db).exists():
        print("Создайте пароль для просмотра учебного проекта. Введите не менее 12 символов и повторите пароль.")
        print("Choose a password for the training workspace. Enter at least 12 characters twice.")
        if not sys.stdin.isatty():
            sys.exit("Откройте Start.cmd в окне терминала. / Open Start.cmd in a terminal.")
        if subprocess.call([*python, *account, "reader", "reader"]):
            sys.exit("Проверьте пароль и повторите запуск. / Check password and try again.")
        marker.touch()
    print("Имя для входа / Sign in as   reader")
print("Данные / Data  ", data)
args = ["serve", "--port", "0"]
if module == "Handover":
    args += ["--data-dir", str(data), "--principal", "reader"]
process = subprocess.Popen([*python, *args], stdout=subprocess.PIPE, encoding="utf-8")
try:
    line = process.stdout.readline().strip()
    if not line:
        sys.exit("Проверьте права на папку данных. / Check access to the data folder.")
    if module == "Handover":
        info = json.loads(line)
        url = info["origin"] + info["form"]
    else:
        url = line.split()[-1]
    if not re.fullmatch(r"http://127\.0\.0\.1:\d+(/[^\s]*)?", url):
        sys.exit("Не удалось открыть локальный адрес. / Invalid local address.")
    print(url, flush=True)
    print("Для остановки нажмите Ctrl+C. / Press Ctrl+C to stop.")
    if "--no-browser" not in sys.argv:
        os.startfile(url)
    for line in process.stdout:
        print(line, end="")
    sys.exit(process.wait())
except KeyboardInterrupt:
    pass
finally:
    if process.poll() is None:
        process.terminate()
        process.wait()
