#!/usr/bin/env python
"""Django's command-line utility for administrative tasks."""
import os
import sys
import tempfile


def main() -> None:
    if "test" in sys.argv[1:]:
        # 测试不碰真实数据目录，也不往里写密钥。
        os.environ.setdefault("DJANGO_SECRET_KEY", "test-only-secret-key")
        os.environ.setdefault("WORKBENCH_DATA_DIR", tempfile.mkdtemp(prefix="workbench-test-"))
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    try:
        from django.core.management import execute_from_command_line
    except ImportError as exc:
        raise ImportError(
            "Couldn't import Django. Are you sure it's installed and "
            "available on your PYTHONPATH environment variable? Did you "
            "forget to activate a virtual environment?"
        ) from exc
    execute_from_command_line(sys.argv)


if __name__ == "__main__":
    main()
