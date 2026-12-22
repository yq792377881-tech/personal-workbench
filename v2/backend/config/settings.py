"""
Django settings for 个人工作台。

单人、只在本机使用。Windows 安装版将数据与程序分开保存。
"""
import os
import secrets
from pathlib import Path

from .paths import default_data_dir, is_redirected

BASE_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BASE_DIR.parent
WORKBENCH_DEMO = os.environ.get("WORKBENCH_DEMO") == "1"
# 个人工作台停用经营管理。历史库中的比较、核查版本和已有引用继续保留。
BUSINESS_ENABLED = False
DATA_DIR = Path(os.environ.get("WORKBENCH_DATA_DIR") or default_data_dir(ROOT_DIR))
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


if any(is_redirected(path) for path in (DATA_DIR, DATA_DIR / "db.sqlite3", DATA_DIR / "secret_key")):
    raise RuntimeError("工作台数据目录、数据库或密钥指向其他位置，请核查后再启动。")
DATA_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)

SECRET_KEY = _load_secret_key()
DEBUG = os.environ.get("DJANGO_DEBUG", "false").lower() == "true"
ALLOWED_HOSTS = ["127.0.0.1", "localhost"]

INSTALLED_APPS = [
    # 没有登录功能；装 auth 只是因为 DRF 启动时会引用它的模型。
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "rest_framework",
    "apps.tracker",
    "apps.journal",
    "apps.planning",
    "apps.attention",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "apps.tracker.middleware.LocalResponseMiddleware",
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
