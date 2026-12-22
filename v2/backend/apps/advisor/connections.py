"""个人工作台出站 MCP。API 只能选已登记的 stdio 别名，不接受可执行文件或命令行参数。"""
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile
from threading import Lock
from urllib.parse import urlsplit

from django.conf import settings
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from apps.planning.calendar import check
from . import bridge

KINDS = ("ask", "plan", "inbox", "review")
NAME = re.compile(r"[a-zA-Z0-9_.-]{1,128}")
LOCAL = {"local": ("personal", "本机助手"), "qwen": ("qwen", "Qwen3 · 本机模型")}
GUARD = Lock()
PROBE = "请只返回 WORKBENCH_OK，此请求仅用于测试 Agent 推理连接。"


def project():
    root = Path(settings.ROOT_DIR)
    source = root / "source"
    if not (root / "agent/client.py").is_file() and source.is_file() and not source.is_symlink():
        try:
            path = Path(source.read_text().strip())
            if path.is_absolute():
                return path
        except (ValueError, OSError, UnicodeError):
            pass
    return root


def clean(text, size):
    return (isinstance(text, str) and 0 < len(text) <= size and text == text.strip()
            and not re.search(r"[\x00-\x1f\x7f-\x9f\u2028\u2029\ud800-\udfff]", text))


def identifier(name):
    return isinstance(name, str) and NAME.fullmatch(name)


def private_file(path, info):
    if not bridge.WINDOWS:
        return info.st_uid == os.getuid() and not info.st_mode & 0o022
    # Windows 的 st_mode 只反映只读属性。检查实际文件 DACL，拒绝其他用户可写的命令登记。
    try:
        import win32api
        import win32security as security
        import pywintypes
    except ImportError:
        return False
    try:
        token = security.OpenProcessToken(win32api.GetCurrentProcess(), 0x0008)
        try:
            user = security.GetTokenInformation(token, security.TokenUser)[0]
        finally:
            token.Close()
        sd = security.GetFileSecurity(str(path), security.OWNER_SECURITY_INFORMATION | security.DACL_SECURITY_INFORMATION)
        acl = sd.GetSecurityDescriptorDacl()
        if sd.GetSecurityDescriptorOwner() != user or acl is None:
            return False
        trusted = {security.ConvertSidToStringSid(user), "S-1-5-18", "S-1-5-32-544"}
        # GENERIC_ALL/WRITE、删除、改属主/权限、写数据/属性。
        write = 0x50000000 | 0xD0000 | 0x116
        for i in range(acl.GetAceCount()):
            header, mask, *fields = acl.GetAce(i)
            if header[0] in (0, 5, 9, 11) and mask & write:
                if security.ConvertSidToStringSid(fields[-1]) not in trusted:
                    return False
        return True
    except (OSError, ValueError, TypeError, pywintypes.error):
        return False


def load(path, fallback):
    try:
        if path.is_symlink():
            raise ValueError
        if not path.exists():
            return fallback
        info = path.stat()
        if not path.is_file() or info.st_size > 512 * 1024 or not private_file(path, info):
            raise ValueError
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict):
            raise ValueError
        return data
    except (OSError, ValueError, RecursionError):
        raise ValidationError("请检查本机 " + path.name + " 的 JSON 格式、所有者和写权限。")


def save(data):
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=settings.DATA_DIR, delete=False) as f:
            tmp = Path(f.name)
            json.dump(data, f, ensure_ascii=False, indent=2)
        tmp.replace(settings.DATA_DIR / "mcp-connections.json")
    except (ValueError, OSError):
        raise ValidationError("保存连接失败，请核对本机工作台数据目录的写权限。")
    finally:
        if tmp:
            tmp.unlink(missing_ok=True)


def python_command(script):
    root = project() / "agent"
    if bridge.WINDOWS:
        return [str(root.parent / "runtime/python.exe"), "-IB", "-X", "utf8", str(root / script)]
    return [str(root / ".venv/bin/python"), "-IB", str(root / script)]


def local_servers():
    servers = {}
    for alias, _ in LOCAL.values():
        if alias == "qwen" and (bridge.WINDOWS or not (project() / "agent/qwen.py").is_file()):
            continue
        python, *args = python_command(alias + ".py")
        servers[alias] = {"command": python, "args": args}
    if settings.WORKBENCH_DEMO:
        return servers, ""
    # 仅从本机手工登记的文件解析命令。向页面只返回别名，不回显路径和参数。
    try:
        data = load(settings.DATA_DIR / "mcp-servers.json", {})
        for alias, endpoint in data.items():
            check(identifier(alias) and alias not in ("personal", "qwen")
                  and isinstance(endpoint, dict) and set(endpoint) == {"command", "args"}
                  and clean(endpoint["command"], 1024) and Path(endpoint["command"]).is_absolute()
                  and (not bridge.WINDOWS or Path(endpoint["command"]).suffix.lower() == ".exe")
                  and isinstance(endpoint["args"], list) and len(endpoint["args"]) <= 32
                  and all(clean(s, 2048) for s in endpoint["args"]), "本机服务登记有误。")
    except ValidationError:
        return servers, "自定义 stdio 服务已暂停。请核对 mcp-servers.json 的格式、所有者和写权限，然后刷新。"
    return {**servers, **data}, ""


def validate_endpoint(transport, target):
    if transport == "stdio":
        check(identifier(target), "请使用已登记的本机服务别名。")
        return
    check(transport == "http" and clean(target, 512)
          and not re.search(r"[\\\s?#@]", target), "请填写无账号、查询参数和片段的 MCP 地址。")
    try:
        url = urlsplit(target)
        if not url.hostname or url.port == 0:
            raise ValueError
    except ValueError:
        raise ValidationError("无法识别 MCP 地址。")
    check(url.scheme == "https" or url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1", "::1"),
          "仅支持 HTTPS 或本机回环 HTTP 地址。")


def resolve(transport, target, servers):
    validate_endpoint(transport, target)
    if transport == "stdio":
        check(target in servers, "该本机服务尚未登记或已移除。")
        return servers[target]
    check(not settings.WORKBENCH_DEMO, "演示库仅允许使用内置连接。")
    return {"url": target}


def validate(row):
    fields = {"name", "transport", "target", "tool", "input", "enabled", "kinds"}
    check(isinstance(row, dict) and fields <= set(row) <= fields | {"id", "revision", "builtin"},
          "请核对连接字段。")
    check(clean(row["name"], 48) and type(row["enabled"]) is bool
          and identifier(row["tool"]) and identifier(row["input"]), "请检查连接名、工具和参数名称。")
    kinds = row["kinds"]
    check(isinstance(kinds, list) and kinds and all(k in KINDS for k in kinds) and len(set(kinds)) == len(kinds),
          "请选择该连接可使用的功能。")
    validate_endpoint(row["transport"], row["target"])
    return {key: row[key] for key in sorted(fields)}


def state(servers):
    data = {} if settings.WORKBENCH_DEMO else load(settings.DATA_DIR / "mcp-connections.json", {})
    rows = data.get("rows", {})
    check(isinstance(rows, dict), "无法读取保存的 Agent 列表。")
    all_rows = {}
    for pk, (alias, name) in LOCAL.items():
        if alias in servers:
            all_rows[pk] = dict(name=name, transport="stdio", target=alias, tool="assist", input="prompt",
                                enabled=True, kinds=list(KINDS))
    for pk, row in rows.items():
        check(identifier(pk), "无法识别保存的连接编号。")
        saved = validate(row)
        if pk in LOCAL:
            if pk not in all_rows:
                continue
            saved = {**all_rows[pk], **{k: saved[k] for k in ("name", "enabled", "kinds")}}
        all_rows[pk] = saved
    enabled = [pk for pk, row in all_rows.items() if row["enabled"]]
    default = data.get("defaultId", "local")
    return {"rows": all_rows, "defaultId": default if default in enabled else next(iter(enabled), "")}


def version(pk, row, servers):
    # 登记的命令行也是授权边界。管理员替换同名命令后，旧预览失效。
    payload = [pk, row, servers.get(row["target"]) if row["transport"] == "stdio" else None]
    return sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


def describe(data, servers):
    command, *args = python_command("server.py") if bridge.WINDOWS else [str(project() / "wb"), "agent", "mcp"]
    return {"connections": [dict(row, id=pk, builtin=pk in LOCAL, revision=version(pk, row, servers))
                            for pk, row in data["rows"].items()],
            "defaultId": data["defaultId"], "localServers": sorted(servers),
            "registry": str(settings.DATA_DIR / "mcp-servers.json"), "command": command, "commandArgs": args}


def existing(data, pk, revision, servers):
    check(identifier(pk) and pk in data["rows"], "找不到所选 Agent，请重新选择。")
    row = data["rows"][pk]
    check(version(pk, row, servers) == revision, "连接设置已变更，请刷新后重新预览。")
    return row


def apply(data, cmd, servers):
    action = cmd.get("action")
    rows = data["rows"]
    if action == "save":
        row = cmd.get("connection")
        new = validate(row)
        pk = row.get("id")
        if pk:
            existing(data, pk, row.get("revision"), servers)
        else:
            check(len(rows) < 32, "最多保留 32 个 Agent 连接。")
            pk = secrets.token_hex(10)
        if pk in LOCAL:
            check(all(new[k] == rows[pk][k] for k in ("transport", "target", "tool", "input")),
                  "内置连接只能更改名称、授权和启用状态。")
        elif new["transport"] == "stdio":
            check(new["target"] not in ("personal", "qwen"), "请直接使用已有的内置连接。")
        resolve(new["transport"], new["target"], servers)
        check(not any(other != pk and r["name"] == new["name"] for other, r in rows.items()),
              "该名称已有 Agent 使用，请换一个名称。")
        rows[pk] = new
    else:
        pk = cmd.get("id")
        row = existing(data, pk, cmd.get("revision"), servers)
        if action == "delete":
            check(pk not in LOCAL, "内置连接可停用，不能删除。")
            del rows[pk]
        elif action in ("enable", "disable"):
            if action == "enable":
                resolve(row["transport"], row["target"], servers)
            row["enabled"] = action == "enable"
        elif action == "default":
            check(row["enabled"], "请先启用该连接。")
            data["defaultId"] = pk
        else:
            raise ValidationError("请选择有效的连接操作。")
    if not rows.get(data["defaultId"], {}).get("enabled"):
        data["defaultId"] = next((key for key, row in rows.items() if row["enabled"]), "")


def selected(pk, revision, kind=None):
    with GUARD:
        servers, _ = local_servers()
        row = existing(state(servers), pk, revision, servers)
        check(row["enabled"], "所选 Agent 已停用。")
        check(not kind or kind in row["kinds"], "该 Agent 未获准处理这类任务。")
        endpoint = resolve(row["transport"], row["target"], servers)
        return {"endpoint": endpoint, "tool": row["tool"], "input": row["input"]}


def send(packet, ticket, timeout):
    args = python_command("client.py")
    with bridge.claim(ticket) as launch:
        try:
            with tempfile.TemporaryDirectory(prefix="personal-mcp-") as cwd:
                env = {"PATH": "/usr/bin:/bin"}
                if bridge.WINDOWS:
                    system = os.environ["SystemRoot"]
                    env = {"SystemRoot": system, "PATH": str(Path(system) / "System32"), "TEMP": cwd, "TMP": cwd}
                proc = launch(args, cwd=cwd, env=env,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
                try:
                    stdout, _ = proc.communicate(json.dumps(packet, ensure_ascii=False).encode(), timeout=timeout)
                except subprocess.TimeoutExpired:
                    bridge.stop(proc)
                    proc.wait()
                    raise ValidationError("等待 MCP 超时，请检查服务后重新预览。")
                check(proc.returncode == 0, "连接中断或请求已取消。")
                result = json.loads(stdout)
        except (OSError, ValueError, RecursionError):
            raise ValidationError("MCP 客户端未就绪，请检查项目内的 agent 运行环境。")
    if "error" in result:
        errors = {"tool": "未发现兼容工具，请在 Agent 中心重新检查工具名和输入参数。",
                  "catalog": "工具列表过大或存在重复工具名称。",
                  "output": "工具未返回有效的文本，或回复超过 32 KiB。",
                  "rejected": "工具未能完成请求，请核对所选 Agent、工具和输入内容。"}
        raise ValidationError(errors.get(result["error"], "无法完成 MCP 通信，请检查服务地址、可用性与权限。"))
    return result


def execute(pk, revision, prompt, kind, ticket):
    packet = selected(pk, revision, kind)
    result = send(dict(packet, prompt=prompt), ticket, 240 if pk == "qwen" else 120)
    return result["answer"]


def same_origin(request, consent=False):
    if request.headers.get("Origin") != f"{request.scheme}://{request.get_host()}":
        raise PermissionDenied("请从本机工作台发起连接操作。")
    check(isinstance(request.data, dict), "请提供 JSON 对象。")
    if consent and request.data.get("consent") is not True:
        raise PermissionDenied("请先确认本次连接测试。")


@api_view(["GET", "POST"])
def connections(request):
    with GUARD:
        servers, warning = local_servers()
        data = state(servers)
        if request.method == "POST":
            same_origin(request)
            check(not settings.WORKBENCH_DEMO, "演示库不保存连接。")
            apply(data, request.data, servers)
            save(data)
        result = describe(data, servers)
        if warning:
            result["registryWarning"] = warning
        return Response(result)


@api_view(["POST"])
def discover(request):
    same_origin(request, consent=True)
    servers, _ = local_servers()
    endpoint = resolve(request.data.get("transport"), request.data.get("target"), servers)
    return Response(send({"endpoint": endpoint}, secrets.token_hex(), 20))


@api_view(["POST"])
def verify(request):
    same_origin(request, consent=True)
    answer = execute(request.data.get("id"), request.data.get("revision"), PROBE, None, secrets.token_hex())
    check(answer.strip() == "WORKBENCH_OK", "工具已响应，未通过固定文本回显测试。请核对推理工具。")
    return Response({"verified": True, "message": "工具已响应并通过合成请求验证。"})
