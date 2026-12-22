"""本机推理 CLI 桥接。

Codex 通过标准输入接收请求。ZCode 0.18 的单次 CLI 调用通过
``--prompt`` 接收请求，使用独立临时目录和用户本机的模型配置。
"""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import tomllib
from threading import Lock
import time

from rest_framework.exceptions import ValidationError

TIMEOUT = 90
ZCODE_TIMEOUT = 120
MAX_BYTES = 32768
TTL = 900
WINDOWS = sys.platform == "win32"


def zcode_resources():
    if not WINDOWS:
        return Path("/Applications/ZCode.app/Contents/Resources")
    local = os.environ.get("LOCALAPPDATA") or Path.home() / "AppData/Local"
    candidates = [Path(local) / "Programs/ZCode/resources"]
    if os.environ.get("ProgramFiles"):
        candidates.append(Path(os.environ["ProgramFiles"]) / "ZCode/resources")
    return next((p for p in candidates if (p / "glm/zcode.cjs").is_file()), candidates[0])


ZCODE_RESOURCES = zcode_resources()
ZCODE_ENTRY = ZCODE_RESOURCES / "glm/zcode.cjs"
ZCODE_BUILTIN_CONFIG = ZCODE_RESOURCES / "config/provider/zcode-builtin.json"
ZCODE_PERSONAL_CONFIG = Path.home() / ".zcode/v2/provider_config.json"
ZCODE_CREDENTIALS = ZCODE_PERSONAL_CONFIG.with_name("credentials.json")
# ZCode 0.18 的单次建议无需搜索、文件、交互、子 Agent 或工作流工具。
ZCODE_UNUSED_TOOLS = (
    "Read", "Write", "Edit", "ApplyPatch", "Bash", "Glob", "Grep",
    "WebFetch", "WebSearch", "web_search", "TodoRead", "TodoWrite",
    "GoalRead", "ReadSessionContext", "AskUserQuestion", "SendMessage",
    "RespondToCoordinator", "TaskOutput", "TaskStop", "js", "js_reset",
    "js_add_node_module_dir", "mcp__node_repl__js", "mcp__node_repl__js_reset",
    "mcp__node_repl__js_add_node_module_dir", "Agent", "Task", "Skill",
    "CreateWorkflow", "AmendWorkflow", "FillWorkflowHole", "submit_result",
)
_guard = Lock()
_active = {}
_used = {}


def environment():
    keys = ("HOME", "PATH", "TMPDIR", "LANG", "LC_ALL")
    if WINDOWS:
        keys += ("SystemRoot", "WINDIR", "USERPROFILE", "APPDATA", "LOCALAPPDATA",
                 "TEMP", "TMP", "PATHEXT", "ProgramFiles")
    return {k: os.environ[k] for k in keys if k in os.environ}


def codex_executable():
    if not WINDOWS:
        program = shutil.which("codex")
        return [program] if program else []
    # npm 的 .cmd 依赖命令解释器；直接运行受支持的原生程序或 Node 入口。
    program = shutil.which("codex.exe")
    if program:
        return [program]
    shim, node = shutil.which("codex.cmd"), shutil.which("node.exe")
    if shim and node:
        entry = Path(shim).parent / "node_modules/@openai/codex/bin/codex.js"
        if entry.is_file():
            return [node, str(entry)]
    return []


def console_options():
    return {"creationflags": subprocess.CREATE_NO_WINDOW} if WINDOWS else {}


def _configured_codex_model():
    """只返回 Codex 全局配置声明的模型标识。"""
    try:
        with (Path.home() / ".codex/config.toml").open("rb") as config_file:
            model = tomllib.load(config_file).get("model")
        if isinstance(model, str) and 0 < len(model) <= 120 and all(
            char.isascii() and (char.isalnum() or char in "-_.:/") for char in model
        ):
            return model
    except (OSError, ValueError):
        return None
    return None


def availability(channel="codex"):
    """返回本机通道状态，不回显配置内容或凭据。"""
    if channel == "zcode":
        node = shutil.which("node.exe" if WINDOWS else "node")
        if not node or not ZCODE_ENTRY.is_file() or not ZCODE_BUILTIN_CONFIG.is_file():
            if WINDOWS:
                return {"ready": False, "message": "未找到兼容的 ZCode 桌面版和 Node.js。也可用 MCP 连接或手动回填。"}
            return {"ready": False, "message": "未找到可用的 ZCode CLI。请确认已安装 ZCode。"}
        if not ZCODE_PERSONAL_CONFIG.is_file():
            return {"ready": False, "message": "未找到 ZCode 本机模型配置。请先在 ZCode 中完成登录或配置。"}
        return {"ready": True, "message": "ZCode CLI 已就绪，模型由 ZCode 本机设置决定。"}
    program = codex_executable()
    if not program:
        return {"ready": False, "message": "未找到 Codex CLI，可复制请求到已有对话。"}
    try:
        with tempfile.TemporaryDirectory(prefix="advisor-status-") as root:
            status = subprocess.run([*program, "login", "status"], env=environment(), cwd=root, **console_options(),
                                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                    stderr=subprocess.DEVNULL, timeout=4, check=False)
        if status.returncode == 0:
            return {"ready": True, "message": "Codex CLI 已登录，直连使用 OpenAI 服务。"}
    except (OSError, subprocess.TimeoutExpired):
        pass
    return {"ready": False, "message": "未检测到 Codex CLI 登录。可复制请求到现有对话，或登录后重新检查。"}


def local_codex_availability():
    """检查是否可以读取本机 Codex 配置。

    该通道不调用 ``codex login status``，因为本机配置可以使用自定义 provider。
    """
    program = codex_executable()
    if not program:
        return {"ready": False, "message": "未找到 Codex CLI。"}
    if not (Path.home() / ".codex/config.toml").is_file():
        return {"ready": False, "message": "未找到本机 Codex 配置。"}
    model = _configured_codex_model()
    message = "本机 Codex 已就绪。" + (f"已配置模型 {model}。" if model else "使用 Codex 本机默认模型。")
    return {"ready": True, "message": message}


def key(ticket):
    return hashlib.sha256(ticket.encode()).hexdigest()


def prune():
    for item in [k for k, expires in _used.items() if expires < time.monotonic()]:
        del _used[item]


def stop(process):
    if process and process.poll() is None:
        if WINDOWS:
            # Windows 没有 killpg。包括 MCP 客户端派生的 stdio 服务在内一并取消。
            try:
                kill = Path(os.environ["SystemRoot"]) / "System32/taskkill.exe"
                subprocess.run([str(kill), "/PID", str(process.pid), "/T", "/F"], **console_options(),
                               stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                               timeout=5, check=False)
            except (OSError, subprocess.TimeoutExpired):
                pass
            if process.poll() is None:
                process.kill()
            return
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


def cancel(ticket):
    with _guard:
        prune()
        token = key(ticket)
        _used[token] = time.monotonic() + TTL
        stop(_active.pop(token, None))


def command(program, schema_file, output_file, local_config=False):
    args = [program, "exec", "--ephemeral", "--skip-git-repo-check",
            "--sandbox", "read-only", "-c", 'approval_policy="never"', "-c", "project_doc_max_bytes=0",
            "-c", 'web_search="disabled"', "-c", "mcp_servers={}", "--enable", "skip_host_skill_discovery"]
    if not local_config:
        args.insert(3, "--ignore-user-config")
    else:
        # 本机配置只决定 provider 和模型。项目规则、MCP 与工具仍全部关闭。
        args.append("--ignore-rules")
    for feature in ("shell_tool", "shell_snapshot", "apps", "plugins", "hooks", "multi_agent", "js_repl",
                    "computer_use", "browser_use", "image_generation", "memories", "view_image", "goals"):
        args.extend(["--disable", feature])
    return [*args, "--output-schema", str(schema_file), "--output-last-message", str(output_file), "-"]


@contextmanager
def claim(ticket):
    """Codex 与 MCP 共用单次发送和取消约束，不能切换通道重放同一预览。"""
    token = key(ticket)
    with _guard:
        prune()
        if token in _used or _active:
            raise ValidationError("请求已提交、已取消或另有建议正在生成。请重新预览。")
        _used[token] = time.monotonic() + TTL
        _active[token] = None

    def launch(*args, **kwargs):
        with _guard:
            if token not in _active:
                raise ValidationError("请求已取消。")
            options = console_options() if WINDOWS else {"start_new_session": True}
            proc = subprocess.Popen(*args, **kwargs, **options)
            _active[token] = proc
            return proc

    try:
        yield launch
        with _guard:
            if token not in _active:
                raise ValidationError("请求已取消。")
    finally:
        with _guard:
            _active.pop(token, None)


def _execute_codex(ticket, prompt, schema, local_config=False):
    try:
        with claim(ticket) as launch:
            program = codex_executable()
            state = local_codex_availability() if local_config else availability()
            if not program or not state["ready"]:
                raise ValidationError(state["message"])
            with tempfile.TemporaryDirectory(prefix="advisor-run-") as root:
                schema_file = Path(root, "response.json")
                schema_file.write_text(json.dumps(schema), encoding="utf-8")
                output_file = Path(root, "result.json")
                args = command(program[-1], schema_file, output_file, local_config=local_config)
                proc = launch([*program[:-1], *args], cwd=root, env=environment(), stdin=subprocess.PIPE,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                try:
                    proc.communicate(prompt.encode("utf-8"), timeout=TIMEOUT)
                except subprocess.TimeoutExpired:
                    stop(proc)
                    proc.wait()
                    raise ValidationError("Codex 等待超时。请重新预览或使用本地功能。")
                if proc.returncode or not output_file.is_file() or output_file.stat().st_size > MAX_BYTES:
                    raise ValidationError("未收到可用的 Codex 建议。请检查命令行版本和登录状态，或改用复制请求。")
                return output_file.read_text(encoding="utf-8")
    except (OSError, UnicodeError):
        raise ValidationError("无法读取 Codex 结果。可改用复制请求。")


def zcode_command(node, prompt):
    return [node, str(ZCODE_ENTRY), "--prompt", prompt, "--mode", "guarded",
            "--toolsearch-mode", "off", "--workflow-mode", "disabled",
            "--total-tokens-reminder", "off", "--disallowed-tools", *ZCODE_UNUSED_TOOLS,
            "--no-browser", "--no-color"]


def _execute_zcode(ticket, prompt):
    """保留本机模型配置，避免载入与本次建议无关的用户技能、插件和会话。"""
    try:
        with claim(ticket) as launch:
            state = availability("zcode")
            if not state["ready"]:
                raise ValidationError(state["message"])
            node = shutil.which("node.exe" if WINDOWS else "node")
            with tempfile.TemporaryDirectory(prefix="advisor-zcode-") as root:
                # ZCode 可能刷新内置 Provider 配置。使用临时副本，不改动已安装的应用。
                builtin = Path(root, "zcode-builtin.json")
                shutil.copyfile(ZCODE_BUILTIN_CONFIG, builtin)
                workspace = Path(root, "work")
                workspace.mkdir()
                env = environment()
                env.update({
                    "ZCODE_BUILTIN_PROVIDER_CONFIG_FILE": str(builtin),
                    "ZCODE_PERSONAL_PROVIDER_CONFIG_FILE": str(ZCODE_PERSONAL_CONFIG),
                    "ZCODE_DATA_BASE_DIR": root,
                    "ZCODE_LOG_DIR": str(Path(root, "logs")),
                    "ZCODE_STORAGE_DIR": str(Path(root, ".zcode")),
                })
                if ZCODE_CREDENTIALS.is_file():
                    # 由 ZCode 自己使用现有登录环境。工作台不读取或复制凭据。
                    env["ZCODE_CREDENTIALS_FILE"] = str(ZCODE_CREDENTIALS)
                proc = launch(zcode_command(node, prompt), cwd=workspace, env=env,
                              stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
                try:
                    stdout, _ = proc.communicate(timeout=ZCODE_TIMEOUT)
                except subprocess.TimeoutExpired:
                    stop(proc)
                    proc.wait()
                    raise ValidationError("ZCode 等待超时。请重新预览或使用本地功能。")
                if proc.returncode or not stdout or len(stdout) > MAX_BYTES:
                    raise ValidationError("未收到可用的 ZCode 建议。请检查 ZCode 登录状态和本机配置。")
                return stdout.decode("utf-8")
    except (OSError, UnicodeError, UnicodeDecodeError):
        raise ValidationError("无法读取 ZCode 结果。请检查 ZCode CLI。")


def execute(ticket, prompt, schema, channel="codex"):
    if channel == "zcode":
        return _execute_zcode(ticket, prompt)
    return _execute_codex(ticket, prompt, schema, local_config=channel == "local-codex")
