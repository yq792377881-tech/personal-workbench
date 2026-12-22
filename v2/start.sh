#!/usr/bin/env bash
set -euo pipefail
umask 077
unset DJANGO_SETTINGS_MODULE DJANGO_DEBUG
cd "$(dirname "$0")"
ROOT="$PWD"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export WORKBENCH_DEMO=0
export WORKBENCH_FRONTEND_DIST="$ROOT/frontend/dist"
export WORKBENCH_DATA_DIR="$ROOT/data"
BUILD=0
OPEN=0
BACKGROUND=0
for opt in "$@"; do
  case "$opt" in
    --background) BACKGROUND=1 ;;
    --demo) export WORKBENCH_DEMO=1 ;;
    --open) OPEN=1 ;;
    --build) BUILD=1 ;;
    *) echo "可用参数 --demo --build --open"; exit 2 ;;
  esac
done
if [[ "$BACKGROUND" == 1 ]]; then
  if [[ "$WORKBENCH_DEMO" == 1 || "$OPEN" == 1 || "$BUILD" == 1 ]]; then echo "后台模式只用于日常库。"; exit 2; fi
  export PYTHONDONTWRITEBYTECODE=1
  if [[ ! -f "$WORKBENCH_FRONTEND_DIST/index.html" || ! -x "$ROOT/backend/.venv/bin/python" ]]; then
    echo "请先构建前端并安装后端依赖。" >&2
    exit 1
  fi
elif [[ "$OPEN" == 1 && "$BUILD" == 0 && "$WORKBENCH_DEMO" == 0 && "${LAB_V2_PORT:-58102}" == 58102 &&
        -f "$HOME/Library/LaunchAgents/local.lab-workbench.v2.plist" ]]; then
  exec "$ROOT/backend/.venv/bin/python" "$ROOT/service.py" open
fi
APP="$HOME/Library/Application Support/LabWorkbench-v2"
if [[ "$WORKBENCH_DEMO" == 0 && "$ROOT" != "$APP" && -f "$APP/source" && "$(cat "$APP/source")" == "$ROOT" ]]; then
  if [[ -e "$ROOT/data" || -L "$ROOT/data" ]]; then echo "存在两个日常目录，请先核对。"; exit 2; fi
  if [[ "$BUILD" == 1 ]]; then echo "常驻版请先构建前端，再运行 backend/.venv/bin/python service.py web"; exit 2; fi
  exec /bin/bash "$APP/start.sh" "$@"
fi
if [[ "${LAB_V2_PORT:-58102}" == "${LAB_V2_DEMO_PORT:-58103}" ]]; then
  echo "演示库和日常库必须使用不同端口。"
  exit 2
fi
if [[ "$WORKBENCH_DEMO" == 1 ]]; then
  DEMODIR="$(mktemp -d "${TMPDIR:-/tmp}/lab-v2-demo.XXXXXXXX")"
  export WORKBENCH_DATA_DIR="$DEMODIR"
  trap 'rm -rf -- "$DEMODIR"' EXIT
  echo "演示模式 · 合成数据，退出时清除。"
  PORT="${LAB_V2_DEMO_PORT:-58103}"
else
  if [[ -L "$ROOT/data" || -L "$ROOT/data/db.sqlite3" ]]; then
    echo "数据目录或数据库是符号链接，请核查后再启动。"
    exit 2
  fi
  PORT="${LAB_V2_PORT:-58102}"
fi
if [[ ! "$PORT" =~ ^[1-9][0-9]{3,4}$ ]] || (( PORT > 65535 )); then echo "无效端口"; exit 2; fi
if [[ "$BUILD" == 1 || ! -f "$WORKBENCH_FRONTEND_DIST/index.html" ]]; then
  (cd frontend; if [[ ! -d node_modules ]]; then npm ci --no-audit --no-fund; fi; npm run build)
fi
cd backend
if [[ ! -x .venv/bin/python ]]; then uv sync --frozen; fi
PY=".venv/bin/python"
URL="http://127.0.0.1:$PORT"
"$PY" -c 'import os,socket,sys
with socket.socket() as sock:
    if sock.connect_ex(("127.0.0.1",int(sys.argv[1]))) == 0:
        variable = "LAB_V2_DEMO_PORT" if os.environ["WORKBENCH_DEMO"] == "1" else "LAB_V2_PORT"
        sys.exit(f"端口 {sys.argv[1]} 已占用。请检查已打开的工作台，或通过 {variable} 指定其他端口。")' "$PORT"
if [[ "$WORKBENCH_DEMO" == 0 && -s "$WORKBENCH_DATA_DIR/db.sqlite3" ]]; then
  "$PY" backup_before_upgrade.py
fi
"$PY" manage.py migrate --noinput >/dev/null
if [[ "$WORKBENCH_DEMO" == 1 ]]; then "$PY" demo.py; fi
if [[ "$OPEN" == 1 ]]; then
  (for i in {1..50}; do
    if curl -fsS --max-time 1 "$URL/api/health/" >/dev/null 2>&1; then open "$URL"; exit; fi
    sleep .2
  done) &
fi
if [[ "$BACKGROUND" == 1 ]]; then
  export WORKBENCH_AUTO_BACKUP=1
  exec "$PY" -m waitress --listen="127.0.0.1:$PORT" config.wsgi:application
fi
echo "个人工作台 $URL  按 Ctrl+C 退出"
"$PY" manage.py runserver "127.0.0.1:$PORT" --noreload
