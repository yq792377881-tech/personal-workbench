#!/usr/bin/env bash
# 一条命令启动实验室管理工作台：必要时构建前端，迁移数据库，然后起服务。
# 用法：./start.sh            没构建过才构建
#       ./start.sh --build    强制重新构建前端
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
PORT="${WORKBENCH_PORT:-58100}"

cd "$ROOT/frontend"
if [ "${1:-}" = "--build" ] || [ ! -f dist/index.html ]; then
  echo "构建前端…"
  npm run build
fi

cd "$ROOT/backend"
if [ ! -d .venv ]; then
  echo "安装后端依赖…"
  uv sync
fi
uv run manage.py migrate --noinput >/dev/null
echo "实验室管理工作台：http://127.0.0.1:${PORT}/"
echo "按 Ctrl+C 停止。"
exec uv run manage.py runserver "127.0.0.1:${PORT}" --noreload
