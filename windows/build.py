"""Build a relocatable, local-only Windows distribution from a clean checkout."""
import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile

module = sys.argv[1]
src = Path("product").resolve()
output = Path("out")
output.mkdir()
kit = Path("EDWall-" + module)
app = kit / "app"
app.mkdir(parents=True)
runtime = kit / "runtime"
runtime.mkdir()
base = Path(sys.base_prefix)
for pattern in ("python.exe", "python3*.dll", "vcruntime*.dll", "LICENSE.txt"):
    for file in base.glob(pattern):
        shutil.copy(file, runtime)
for name in ["Lib", "DLLs"]:
    shutil.copytree(base / name, runtime / name, ignore=shutil.ignore_patterns(
        "__pycache__", "site-packages", "test", "tests", "idlelib", "tcl*", "tk8*",
        "tkinter", "turtledemo", "ensurepip", "_test*", "_tkinter.*", "*.pdb", "*.lib"))
assert (runtime / "python314.dll").exists()
(runtime / "python314._pth").write_text(".\nLib\nDLLs\n..\\app\n..\\app\\src\n..\\app\\packages\n")
for name in ("LICENSE", "NOTICE", "SBOM.json", "LICENSES.md", "requirements-supply.txt"):
    if (src / name).is_file():
        shutil.copy(src / name, app)

def pip(*args):
    subprocess.run([sys.executable, "-m", "pip", *args], check=True)

if module == "Hub":
    for folder in ("src/server", "src/portable", "src/tectum", "fixtures"):
        shutil.copytree(src / folder, app / folder)
    pip("install", "--only-binary=:all:", "--no-compile", "--target", app / "packages",
        "-r", src / "requirements-supply.txt")
    for sub in ("bin", "Scripts"):
        if (app / "packages" / sub).is_dir():
            shutil.rmtree(app / "packages" / sub)
    cli = "server"
elif module == "Audit":
    pip("wheel", "--no-deps", "-w", output, src)
    wheel, = output.glob("*.whl")
    with zipfile.ZipFile(wheel) as z:
        assert "tectum/audit/local_window.py" in z.namelist()
        z.extractall(app)
    cli = "tectum.audit.web"
elif module == "Handover":
    shutil.copytree(src / "src/handover", app / "handover")
    for folder in ("fixtures/ho-1-pre", "fixtures/ct3-server"):
        shutil.copytree(src / folder, app / folder)
    cli = "handover.server_local"
else:
    raise SystemExit(1)

(kit / "start.py").write_text(Path("windows/start.py").read_text(encoding="utf8").replace("PRODUCT", module), encoding="utf8")
for filename, command in [("Start", '"%~dp0start.py"'), ("EDWall", "-m " + cli)]:
    (kit / (filename + ".cmd")).write_text(
        '@echo off\nsetlocal\npushd "%~dp0app" || exit /b 1\n'
        '"%~dp0runtime\\python.exe" -X utf8 -B -u ' + command + ' %*\n'
        'set "result=%errorlevel%"\npopd\n' +
        ('if not "%result%"=="0" pause\n' if filename == "Start" else "") +
        'exit /b %result%\n', encoding="ascii")
where = ("app\\.local\\Training" if module == "Hub" else "%LOCALAPPDATA%\\EDWall\\" + module + "\\Training")
(kit / "START.txt").write_text(f"""EDWall {module} · Spatial Studio · Windows x64
Распакуйте архив в новую папку с правом записи. Откройте Start.cmd и оставьте окно открытым.
Если появится запрос, создайте пароль учебной учётной записи reader и повторите его. Не используйте рабочий пароль.
Для остановки нажмите Ctrl+C. Сохраните копию данных перед обновлением.
Extract to a writable directory and run Start.cmd. Keep the window open. If prompted, create a new password for reader.
Training only. Press Ctrl+C to stop. Back up your data before updating.
Данные / Data    {where}
Справка для администратора / Administration    EDWall.cmd --help
""", encoding="utf-8-sig")
file = output / ("EDWall-" + module + "-Server" + ("-Windows" if module == "Audit" else "") + ".zip")
with zipfile.ZipFile(file, "x", compression=8) as z:
    for item in sorted(kit.rglob("*")):
        if item.is_file():
            z.write(item)
for item in output.iterdir():
    print(item.name, hashlib.sha256(item.read_bytes()).hexdigest())
