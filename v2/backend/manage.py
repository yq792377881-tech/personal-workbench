#!/usr/bin/env python
"""Django's command-line utility for administrative tasks."""
import os
import sys
import tempfile
from contextlib import ExitStack


def main() -> None:
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    try:
        from django.core.management import execute_from_command_line
    except ImportError as exc:
        raise ImportError(
            "Couldn't import Django. Are you sure it's installed and "
            "available on your PYTHONPATH environment variable? Did you "
            "forget to activate a virtual environment?"
        ) from exc
    with ExitStack() as resources:
        if "test" in sys.argv[1:]:
            # 测试独立建库，无论退出状态都清理本次创建的目录。
            os.environ["DJANGO_SECRET_KEY"] = "test-only-secret-key"
            os.environ["WORKBENCH_DATA_DIR"] = resources.enter_context(
                tempfile.TemporaryDirectory(prefix="workbench-v2-test-")
            )
        execute_from_command_line(sys.argv)


if __name__ == "__main__":
    main()
