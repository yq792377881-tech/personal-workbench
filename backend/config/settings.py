"""
Django settings for 实验室管理工作台。

单人、只在本机使用：没有登录，数据放在项目目录的 data/ 下。
"""
import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BASE_DIR.parent
DATA_DIR = Path(os.environ.get("WORKBENCH_DATA_DIR") or ROOT_DIR / "data")
FRONTEND_DIST = Path(os.environ.get("WORKBENCH_FRONTEND_DIST") or ROOT_DIR / "frontend" / "dist")


def _load_secret_key() -> str:
    """优先取环境变量；否则在数据目录里生成并保存一个，免去首次配置。"""
    from_env = os.environ.get("DJANGO_SECRET_KEY")
    if from_env:
        return from_env
    key_file = DATA_DIR / "secret_key"
    if key_file.exists():
        value = key_file.read_text(encoding="utf-8").strip()
        if value:
            return value
    value = secrets.token_urlsafe(48)
    key_file.write_text(value, encoding="utf-8")
    key_file.chmod(0o600)
    return value


DATA_DIR.mkdir(parents=True, exist_ok=True)

SECRET_KEY = _load_secret_key()
DEBUG = os.environ.get("DJANGO_DEBUG", "false").lower() == "true"
ALLOWED_HOSTS = ["127.0.0.1", "localhost"]

INSTALLED_APPS = [
    # 没有登录功能；装 auth 只是因为 DRF 启动时会引用它的模型。
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "rest_framework",
    "apps.tracker",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.middleware.common.CommonMiddleware",
    "apps.tracker.middleware.SameOriginWriteMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {"context_processors": []},
    },
]

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": DATA_DIR / "db.sqlite3",
        "OPTIONS": {"timeout": 20},
    }
}

LANGUAGE_CODE = "zh-hans"
TIME_ZONE = "Asia/Shanghai"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# 构建好的前端由 WhiteNoise 直接托管。目录不存在时它会安静跳过，不影响接口和测试。
WHITENOISE_ROOT = str(FRONTEND_DIST)
WHITENOISE_AUTOREFRESH = True
WHITENOISE_INDEX_FILE = True

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.AllowAny"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "TEST_REQUEST_DEFAULT_FORMAT": "json",
}
