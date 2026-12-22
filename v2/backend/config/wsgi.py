"""
WSGI config for 个人工作台.
"""

import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

application = get_wsgi_application()

# 仅在常驻服务启动时创建一个工作线程，迁移、测试、演示与命令行均不启动。
if os.environ.get("WORKBENCH_AUTO_BACKUP") == "1":
    from apps.tracker.backups import start_worker
    start_worker()
