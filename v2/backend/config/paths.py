"""安装程序、Django 和升级前备份共用的数据位置。"""
import os
from pathlib import Path
import sys


def is_redirected(path: Path) -> bool:
    return path.is_symlink() or path.is_junction()


def default_data_dir(root_dir: Path) -> Path:
    if sys.platform != "win32":
        return root_dir / "data"
    # 程序可独立更新或卸载，个人数据留在当前 Windows 用户的目录。
    local = Path(os.environ.get("LOCALAPPDATA", ""))
    if not local.is_absolute():
        raise RuntimeError("找不到当前用户的本地应用数据目录，请核对 LOCALAPPDATA。")
    base = local / "PersonalWorkbench"
    if is_redirected(base):
        raise RuntimeError("个人工作台目录指向其他位置，请核查后再启动。")
    return base / "data"
