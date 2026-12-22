from pathlib import Path

from django.conf import settings
from django.http import HttpResponse


def spa_index(request):
    """兜底：不是 /api/ 的路径都交给前端入口。前端用 hash 路由，这里主要是首页。"""
    index = Path(settings.FRONTEND_DIST) / "index.html"
    if index.is_file():
        return HttpResponse(index.read_text(encoding="utf-8"), content_type="text/html; charset=utf-8")
    return HttpResponse(
        "前端还没有构建。在项目根目录执行 ./start.sh（会自动构建），或在 frontend/ 下运行 npm run build。",
        content_type="text/plain; charset=utf-8",
    )
