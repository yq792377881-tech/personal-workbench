"""
同源校验。应用没有登录，任何本机进程都能调接口，但浏览器里的其他网页不该能偷偷写入。

浏览器发跨站写请求时一定带 Origin，所以只认这一条：带了的，必须和本次请求的 Host 一致。
"""
from urllib.parse import urlsplit

from django.http import JsonResponse

SAFE_METHODS = {"GET", "HEAD", "OPTIONS", "TRACE"}


class LocalResponseMiddleware:
    """对静态入口和接口都生效，避免浏览器自动请求外部资源或缓存私人记录。"""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        response["Content-Security-Policy"] = (
            "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
            "object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        )
        response["Referrer-Policy"] = "no-referrer"
        if request.path.startswith("/api/"):
            response["Cache-Control"] = "no-store"
        return response


class SameOriginWriteMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.method not in SAFE_METHODS:
            origin = request.headers.get("Origin")
            if origin and urlsplit(origin).netloc != request.get_host():
                return JsonResponse({"detail": "拒绝跨站写入请求。"}, status=403)
        return self.get_response(request)
