"""在独立临时目录为 Windows x64 制作离线包。不要复制开发目录或常驻目录。"""
import argparse
import hashlib
from pathlib import Path
import shutil
import subprocess
import tempfile
import tomllib
from zipfile import ZipFile, ZIP_DEFLATED

from PIL import Image

HERE = Path(__file__).resolve().parent
V2 = HERE.parent
VERSION = "3.4.0"
NAME = f"PersonalWorkbench-{VERSION}-Windows-x64"
PYTHON = "3.13.17"
URL = f"https://www.python.org/ftp/python/{PYTHON}/python-{PYTHON}-embed-amd64.zip"
SHA256 = "9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38"
WIN32 = "pywin32==312 --hash=sha256:c53e878d15a1c44788082bfe712a905433473aa38f86375b7cf8b45e3acbaaf9"


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def copy(source, target):
    if not source.is_file() or source.is_symlink():
        raise RuntimeError(f"不是常规文件：{source.name}")
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)


def crlf(source, target, encoding):
    target.write_text(source.read_text(encoding="utf-8"), encoding=encoding, newline="\r\n")


def needed(file):
    # uv 在构建机生成的命令脚本含本地解释器路径。仅打包运行时库与授权声明。
    if file.parts[0] in ("bin", "Scripts", "adodbapi", "pythonwin", "win32comext", "isapi",
                         "win32com", "pythoncom.py", "PyWin32.chm"):
        return False
    if file.parts[0] == "win32":
        return str(file.as_posix()) in {
            "win32/lib/pywin32_bootstrap.py", "win32/lib/pywintypes.py", "win32/lib/win32con.py",
            "win32/lib/winerror.py", "win32/lib/win32timezone.py", "win32/_win32sysloader.pyd",
            "win32/win32api.pyd", "win32/win32gui.pyd", "win32/win32security.pyd",
            "win32/win32event.pyd", "win32/win32job.pyd", "win32/License.txt",
        }
    if file.parts[0].endswith(".dist-info"):
        return file.parts[1] in ("METADATA", "WHEEL", "licenses", "LICENSE.txt")
    if file.name.startswith(".") or file.suffix in (".pyc", ".map", ".exe", ".po"):
        return False
    if any(part in ("__pycache__", "tests", "examples", "benchmarks") for part in file.parts):
        return False
    if file.parts[0] in ("django", "rest_framework"):
        if "static" in file.parts or "project_template" in file.parts or "app_template" in file.parts:
            return False
        if "locale" in file.parts and file.suffix == ".mo":
            return file.parent.parent.name in ("en", "zh_Hans", "zh_Hant")
    return True


def prepare_runtime(build, app, archive):
    if not archive:
        archive = build / "python.zip"
        subprocess.run(["curl", "--fail", "-sSL", "--retry", "3", "--proto", "=https",
                        URL, "-o", archive], check=True)
    if sha(archive) != SHA256:
        raise RuntimeError("Python 官方归档校验未通过")
    runtime = app / "runtime"
    with ZipFile(archive) as package:
        package.extractall(runtime)
    # 启用隔离路径。import site 处理 pywin32.pth，不引用机器上的用户模块。
    (runtime / "python313._pth").write_text(
        "python313.zip\n.\nLib/site-packages\nLib/site-packages/win32\nLib/site-packages/win32/lib\n"
        "../backend\n../agent\nimport site\n", encoding="ascii", newline="\r\n")
    packages = tomllib.loads((V2 / "backend/uv.lock").read_text())["package"]
    pins = [f"{p['name']}=={p['version']} --hash={p['wheels'][0]['hash']}"
            for p in packages if "registry" in p["source"]]
    req = build / "requirements-win.txt"
    req.write_text((V2 / "agent/requirements.lock").read_text() + "\n" + "\n".join(pins + [WIN32]) + "\n")
    deps = build / "deps"
    subprocess.run(["uv", "pip", "install", "--require-hashes", "--only-binary", ":all:",
                    "--python-platform", "x86_64-pc-windows-msvc", "--python-version", "3.13",
                    "--link-mode", "copy", "--target", deps, "-r", req], check=True)
    for source in deps.rglob("*"):
        relative = source.relative_to(deps)
        if source.is_file() and needed(relative):
            copy(source, runtime / "Lib/site-packages" / relative)


def prepare_app(app):
    app.mkdir()
    for part in ("apps", "config"):
        for source in (V2 / "backend" / part).rglob("*.py"):
            if not source.name.startswith("test") and source.name != "wb.py":
                copy(source, app / source.relative_to(V2))
    copy(V2 / "backend/backup_before_upgrade.py", app / "backend/backup_before_upgrade.py")
    for script in ("personal.py", "server.py", "client.py", "wb_win.py"):
        copy(V2 / "agent" / script, app / "agent" / script)
    crlf(V2 / "agent/wb.cmd", app / "wb.cmd", "ascii")
    copy(HERE / "launch.py", app / "launch.py")
    crlf(HERE / "guide.txt", app / "使用说明.txt", "utf-8-sig")
    (app / "workbench.install").write_text("PersonalWorkbench " + VERSION, encoding="ascii")
    front = V2 / "frontend"
    with Image.open(front / "src/art/personal.png") as logo:
        logo.save(app / "workbench.ico", sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128)])
    subprocess.run(["npm", "run", "typecheck"], cwd=front, check=True)
    web = app / "frontend/dist"
    subprocess.run(["node", "--input-type=module", "-e",
                    "import {build} from 'vite'; await build({build:{outDir:process.argv[1],"
                    "license:{fileName:'LICENSES.txt'},sourcemap:false},publicDir:false})",
                    str(web)], cwd=front, check=True)
    (web / "LICENSES.txt").rename(app / "Web-LICENSES.txt")
    copy(front / "node_modules/@fontsource/ibm-plex-mono/LICENSE", app / "Font-LICENSE.txt")


def audit(app):
    bad = {"data", ".env", ".venv", ".codex", ".git", ".agents", "node_modules", "__pycache__",
           "secret_key", "source", "mcp-servers.json", "mcp-connections.json", ".ds_store", "backups"}
    files = []
    markers = [b"/Users/", b"/var/folders/", str(Path.home()).encode(), str(V2).encode()]
    for file in sorted(p for p in app.rglob("*") if p.is_file()):
        rel = file.relative_to(app)
        if (file.is_symlink() or bad.intersection(part.lower() for part in rel.parts)
                or (file.suffix.lower() == ".pem" and rel.as_posix() != "runtime/Lib/site-packages/certifi/cacert.pem")
                or file.suffix.lower() in (".db", ".sqlite", ".sqlite3", ".log", ".map", ".pyc", ".key", ".pfx")
                or any(mark in file.read_bytes() for mark in markers)):
            raise RuntimeError(f"请检查意外文件或本机路径：{rel}")
        files.append(f"{sha(file)}  {rel.as_posix()}")
    (app / "files.sha256").write_text("\n".join(files) + "\n", encoding="utf-8")
    print(f"已检查 {len(files)} 个程序文件。")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--python-zip", type=Path)
    parser.add_argument("--output", type=Path, default=V2.parent / "dist/windows")
    args = parser.parse_args()
    out = args.output.resolve()
    with tempfile.TemporaryDirectory(prefix="pw-windows-") as folder:
        build = Path(folder).resolve()
        app = build / "app"
        prepare_app(app)
        prepare_runtime(build, app, args.python_zip)
        audit(app)
        size = sum(p.stat().st_size for p in app.rglob("*") if p.is_file()) // 1024
        exe = build / (NAME + "-Setup.exe")
        subprocess.run(["makensis", "-V3", "-INPUTCHARSET", "UTF8", f"-DVERSION={VERSION}",
                        f"-DPAYLOAD={app}", f"-DOUTPUT={exe}", f"-DSIZE_KB={size}",
                        HERE / "installer.nsi"], check=True)
        share = build / (NAME + ".zip")
        with ZipFile(share, "w", compression=ZIP_DEFLATED) as package:
            package.write(exe, exe.name)
            package.write(app / "使用说明.txt", "使用说明.txt")
            package.writestr("SHA256.txt", sha(exe) + "  " + exe.name + "\r\n")
        with ZipFile(share) as package:
            if package.testzip() or package.read(exe.name) != exe.read_bytes():
                raise RuntimeError("安装包压缩校验失败")
        out.mkdir(exist_ok=True, parents=True)
        for package in (share, exe):
            copy(package, out / package.name)
            print(sha(package), out / package.name)


if __name__ == "__main__":
    main()
