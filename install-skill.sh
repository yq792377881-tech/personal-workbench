#!/usr/bin/env bash
# 仅安装项目内技能。遇到手工编辑的副本保留原文件。
set -euo pipefail
[[ $# == 0 ]] || { echo "只支持安装到当前项目，不接受其他目录。" >&2; exit 2; }
ROOT="$(cd "$(dirname "$0")" && pwd -P)"
SOURCE="$ROOT/skill/lab-workbench/SKILL.md"
DEST="$ROOT/.agents/skills/lab-workbench"
for item in "$ROOT/.agents" "$ROOT/.agents/skills" "$DEST" "$DEST/SKILL.md"; do
    [[ ! -L "$item" ]] || { echo "目标为符号链接，已停止。" >&2; exit 2; }
done
mkdir -p "$DEST"
if [[ -e "$DEST/SKILL.md" ]]; then
    cmp -s "$SOURCE" "$DEST/SKILL.md" || { echo "项目已有不同版本，请先核对并合并。" >&2; exit 2; }
else
    cp -n "$SOURCE" "$DEST/SKILL.md"
fi
echo "项目技能已就绪　$DEST/SKILL.md"
