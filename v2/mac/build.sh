#!/bin/bash
set -euo pipefail
umask 077
source_dir="$(cd "$(dirname "$0")" && pwd)"
output="${1:-$source_dir/build}"
if [[ $# -gt 1 || "$output" == -* && "$output" != --test ]]; then
    echo '用法  ./build.sh [输出目录 | --test]' >&2
    exit 2
fi
name="工作台助手.app"
if [[ "$output" == --test ]]; then
    staging="$(mktemp -d "${TMPDIR:-/tmp}/lab-menu-test.XXXXXXXX")"
else
    if [[ -e "$output/$name" || -L "$output/$name" ]]; then
        echo "已保留现有的 $output/${name}，请指定新的输出目录。" >&2
        exit 1
    fi
    mkdir -p "$output"
    output="$(cd "$output" && pwd)"
    staging="$(mktemp -d "$output/.lab-menu-build.XXXXXXXX")"
fi
trap 'rm -r -- "$staging"' EXIT
app="$staging/$name"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$source_dir/Personal.icns" "$source_dir/StatusTemplate.png" "$app/Contents/Resources/"
cp "$source_dir/Info.plist" "$app/Contents/Info.plist"
/usr/bin/plutil -lint "$app/Contents/Info.plist"
export TMPDIR="$staging"
/usr/bin/clang -fobjc-arc -fblocks -Wall -Werror -Os -mmacosx-version-min=12.0 \
    -framework AppKit -framework Carbon "$source_dir/main.m" -o "$app/Contents/MacOS/WorkbenchMenu"
/usr/bin/codesign --force --sign - --timestamp=none "$app"
/usr/bin/codesign --verify --strict "$app"
# 独立运行同一份程序，避免 AppKit 把临时 .app 注册到系统。
mkdir -p "$staging/test-home"
cp "$app/Contents/MacOS/WorkbenchMenu" "$staging/SelfTest"
HOME="$staging/test-home" CFFIXED_USER_HOME="$staging/test-home" "$staging/SelfTest" --self-test
if [[ "$output" != --test ]]; then
    mv "$app" "$output/"
    echo "双击 $output/$name 即可启动。"
fi
