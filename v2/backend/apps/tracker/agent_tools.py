"""MCP 和受限命令行共用一份白名单。没有审批、删除或任意查询入口。"""
import json
import sys

from django.db import connection
from rest_framework.exceptions import APIException

from . import agent_reads, agent_proposals

LIMIT = 512 * 1024
REQUEST = {"type": "string", "pattern": "^[a-zA-Z0-9_-]{8,80}$"}
ID = {"type": ["integer", "null"], "minimum": 1, "maximum": 9007199254740991}
DAY = {"type": ["string", "null"], "format": "date"}
PRIORITY = {"type": "string", "enum": ["low", "medium", "high"]}


def string(limit, minimum=1):
    return {"type": "string", "minLength": minimum, "maxLength": limit}


def schema(fields, *required):
    return dict(type="object", properties=fields, required=list(required), additionalProperties=False)


def action(name, fields, *required):
    return schema({"kind": {"type": "string", "const": name}, **fields}, "kind", *required)


ACTIONS = [
    action("task", dict(title=string(300), matterId=ID, dueDate=DAY, plannedDate=DAY, priority=PRIORITY,
                        notes=string(10000, 0)), "title"),
    action("task_update", dict(
        taskId={**ID, "type": "integer"},
        expectedUpdatedAt={"type": "string", "format": "date-time"},
        changes={**schema(dict(priority=PRIORITY, plannedDate=DAY, dueDate=DAY, matterId=ID)), "minProperties": 1},
    ), "taskId", "expectedUpdatedAt", "changes"),
    action("matter", dict(title=string(200), priority=PRIORITY, nextStep=string(300, 0)), "title"),
    action("log", dict(content=string(20000), matterId=ID, date={"type": "string", "format": "date"}), "content"),
    action("method", dict(title=string(160), fact=string(4000), decision=string(2000, 0), method=string(4000),
                          applicability=string(1000), reference=string(2000), matterId=ID),
           "title", "fact", "method", "applicability", "reference"),
    action("report", dict(week={"type": "string", "pattern": "^[0-9]{4}-W[0-9]{2}$"}, text=string(100000),
                          revision={"type": "integer", "minimum": 0, "maximum": 2147483646}),
           "week", "text", "revision"),
]
TOOLS = {
    **agent_reads.TOOLS,
    "wb_propose": dict(
        description="按本人要求提交待审建议，正式记录仅在工作台本人确认后写入。source 填来源，"
                    "requestId 用唯一随机编号，重试沿用。事项须先存在。写周报需用 wb_weekly 取得版本并保留四段标题。"
                    "调整未完成、非周期待办用 task_update，expectedUpdatedAt 原样复制 wb_find 的 updatedAt。"
                    "仅提交需调整的字段，日期或事项传 null 表示清空，原排期保持不变。"
                    "method 仅按本人选定材料提议新增待验证的私人复盘，保留出处和适用条件，不得代为验证。"
                    "只做总结时不要调用，待审核不代表已写入。",
        inputSchema=schema(dict(requestId=REQUEST, source=string(120),
                                actions=dict(type="array", minItems=1, maxItems=20, items={"oneOf": ACTIONS})),
                           "requestId", "source", "actions")),
    "wb_receipt": dict(description="凭 requestId 查询建议是否已处理和实际写入的记录编号，不返回建议正文。",
                       inputSchema=schema({"requestId": REQUEST}, "requestId")),
}


def invoke(name, args):
    if not isinstance(args, dict):
        raise ValueError("输入必须是 JSON 对象。")
    if name in agent_reads.TOOLS:
        return agent_reads.call(name, args)
    if name == "wb_propose":
        data, created = agent_proposals.submit(args)
        # 不回显提交的正文、关联事项名称或审批令牌。
        data = {k: data[k] for k in ("id", "requestId", "status", "results", "warnings", "selection") if k in data}
        data["newProposal"] = created
    elif name == "wb_receipt" and set(args) == {"requestId"}:
        data = agent_proposals.receipt(args["requestId"])
    else:
        raise ValueError("未开放的工具或参数不符合要求。")
    data["reviewPath"] = "/#/agent?focus=" + str(data["id"])
    return data


def unique(pairs):
    values = dict(pairs)
    if len(values) != len(pairs):
        raise ValueError("参数存在重复字段。")
    return values


def invalid_number(_):
    raise ValueError("请提供有效的 JSON 数值。")


def main(argv, stdin):
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1 FROM django_migrations WHERE app = %s AND name = %s",
                           ["tracker", "0014_agent_review"])
            if not cursor.fetchone() or "tracker_agentproposal" not in connection.introspection.table_names(cursor):
                raise RuntimeError("尚未完成工作台升级。")
        if argv == ["list"]:
            result = TOOLS
        elif len(argv) == 2 and argv[0] == "call" and argv[1] in TOOLS:
            raw = stdin.read(LIMIT + 1)
            if len(raw) > LIMIT:
                raise ValueError("单次请求最多 512 KiB，请分批。")
            result = invoke(argv[1], json.loads(raw.decode("utf-8"), object_pairs_hook=unique, parse_constant=invalid_number))
        else:
            raise ValueError("使用 wb agent list 或 wb agent call 工具名，从标准输入传入 JSON。")
        payload = {"ok": True, "data": result}
    except APIException as exc:
        message = exc.detail.get("detail") if isinstance(exc.detail, dict) else exc.detail
        payload = {"ok": False, "code": exc.status_code,
                   "message": str(message) if isinstance(message, str) else "请核对提交内容。"}
    except (UnicodeError, json.JSONDecodeError, RecursionError):
        payload = {"ok": False, "code": 400, "message": "请提供有效的 UTF-8 JSON 对象。"}
    except ValueError as exc:
        payload = {"ok": False, "code": 400, "message": str(exc)}
    except Exception:
        payload = {"ok": False, "code": 503, "message": "工作台暂时不可用，请检查本机版本和数据库状态。"}
    print(json.dumps(payload, ensure_ascii=False, allow_nan=False))
    return 0 if payload["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:], sys.stdin.buffer))
