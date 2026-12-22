"""外部智能体只能提交建议、查询回执。业务写入仅发生在本人确认的事务内。"""
import json
import re
from contextlib import contextmanager
from datetime import date
from hashlib import sha256

from django.core import signing
from django.db import IntegrityError, OperationalError, transaction
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import APIException, NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response

from apps.journal.models import Review
from . import services
from .models import AgentProposal, Matter, Priority, Task, WeeklyReport, WorkLog

Status = AgentProposal.Status
SALT = "agent-proposal-decision-v1"
MAX_ID = 2**53 - 1
FIELDS = {
    "task": {"kind", "title", "matterId", "dueDate", "plannedDate", "priority", "notes"},
    "log": {"kind", "content", "matterId", "date"},
    "method": {"kind", "title", "fact", "decision", "method", "applicability", "reference", "matterId"},
    "matter": {"kind", "title", "priority", "nextStep"},
    "report": {"kind", "week", "text", "revision"},
    "task_update": {"kind", "taskId", "expectedUpdatedAt", "changes"},
}


class Conflict(APIException):
    status_code = 409


def invalid(message):
    raise ValidationError({"detail": message})


@contextmanager
def operation():
    try:
        with transaction.atomic():
            yield
    except services.StaleReport as exc:
        raise Conflict("周报版本已变更，未写入本批建议。") from exc
    except IntegrityError as exc:
        raise Conflict("记录有冲突，请重新核对提案状态。") from exc
    except OperationalError as exc:
        if "locked" not in str(exc).lower():
            raise
        raise Conflict("其他操作正在写入，请稍后查询提案状态。") from exc


def fingerprint(value):
    return sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def check_request_id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{8,80}", value):
        invalid("requestId 只接受 8 至 80 位英文字母、数字、下划线和短横线。")


def text(value, field, limit, *, required=True):
    if (not isinstance(value, str) or len(value) > limit or (required and not value.strip())
            or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]", value)):
        invalid(f"{field}须为{'非空' if required else ''}文本，最多 {limit} 字。")
    return value.strip()


def day(value, field):
    try:
        parsed = date.fromisoformat(value)
    except (ValueError, TypeError):
        invalid(f"{field}须为有效的 YYYY-MM-DD 日期。")
    if parsed.isoformat() != value:
        invalid(f"{field}须为 YYYY-MM-DD 格式。")
    return value


def report_parts(action):
    week = action.get("week")
    if not isinstance(week, str) or not re.fullmatch(r"[0-9]{4}-W[0-9]{2}", week):
        invalid("周次须为 YYYY-Www 格式。")
    year, number = map(int, week.split("-W"))
    if not 2000 <= year <= 2100:
        invalid("请选择 2000 至 2100 年的周次。")
    revision = action.get("revision")
    if type(revision) is not int or not 0 <= revision <= 2147483646:
        invalid("周报版本须为非负整数。")
    try:
        services.iso_week_bounds(year, number)
    except ValueError:
        invalid("指定的 ISO 周次不存在。")
    body = text(action.get("text"), "周报", 100000)
    headings = [heading for key, heading in services.REPORT_SECTIONS]
    # 旧版解析器也允许标题紧接括号，此处拒绝这种歧义，防止误吞同一行正文。
    lines = (line.strip() for line in body.splitlines())
    found = [line for line in lines if any(line == h or line.startswith((h + "（", h + "(")) for h in headings)]
    if found != headings:
        invalid("周报须依次保留四段固定标题，各出现一次。")
    try:
        title, sections = services.parse_report_text(body)
    except ValueError as exc:
        invalid(str(exc))
    if len(title.splitlines()) != 1 or len(title) > 200:
        invalid("请在周报第一行填写不超过 200 字的标题。")
    return year, number, title, sections


def action_fields(raw, today):
    if not isinstance(raw, dict) or not isinstance(raw.get("kind"), str) or raw["kind"] not in FIELDS:
        invalid("仅支持新增待办、日志、事项、待验证方法、调整待办和写入周报。")
    kind = raw["kind"]
    if raw.keys() - FIELDS[kind]:
        invalid(f"{kind} 动作含不支持的字段，请核对后重提。")
    if kind == "task_update":
        from .agent_task_updates import validate
        return validate(raw)
    row = dict(raw)
    if kind in ("task", "matter"):
        row["title"] = text(raw.get("title"), "标题", 300 if kind == "task" else 200)
        if row.setdefault("priority", "medium") not in Priority.values:
            invalid("优先级须为 high、medium 或 low。")
    if kind in ("task", "log", "method"):
        pk = raw.get("matterId")
        if pk is not None and (type(pk) is not int or not 0 < pk <= MAX_ID):
            invalid("所属事项须为有效的整数编号或 null。")
    if kind == "task":
        for key in ("dueDate", "plannedDate"):
            if row.get(key) is not None:
                day(row[key], key)
        row["notes"] = text(raw.get("notes", ""), "待办备注", 10000, required=False)
    elif kind == "matter":
        row["nextStep"] = text(raw.get("nextStep", ""), "下一步", 300, required=False)
    elif kind == "log":
        row["content"] = text(raw.get("content"), "日志", 20000)
        row["date"] = day(raw.get("date", today), "日志日期")
    elif kind == "method":
        row["title"] = text(raw.get("title"), "复盘主题", 160)
        row["fact"] = text(raw.get("fact"), "事实与结果", 4000)
        row["decision"] = text(raw.get("decision", ""), "判断与依据", 2000, required=False)
        row["method"] = text(raw.get("method"), "方法与例外", 4000)
        row["applicability"] = text(raw.get("applicability"), "适用条件", 1000)
        row["reference"] = text(raw.get("reference"), "出处", 2000)
    else:
        report_parts(row)
    return row


def prepare(payload):
    if not isinstance(payload, dict) or set(payload) != {"requestId", "source", "actions"}:
        invalid("提案只接受 requestId、source 和 actions 三个字段。")
    check_request_id(payload["requestId"])
    source = text(payload["source"], "来源", 120)
    actions = payload["actions"]
    if not isinstance(actions, list) or not 1 <= len(actions) <= 20:
        invalid("每批需提交 1 至 20 条动作。")
    today = timezone.localdate().isoformat()
    rows = [action_fields(raw, today) for raw in actions]
    return source, rows


def check_overlaps(rows):
    """同批不能以不同动作变更同一待办，或在执行后形成相同去重键。"""
    reports, task_ids, keys, methods = set(), set(), set(), set()
    for row in rows:
        kind = row["kind"]
        if kind == "report":
            if row["week"] in reports:
                invalid("同一批提案中请勿重复提交同一周报。")
            reports.add(row["week"])
        elif kind == "method":
            # 只在本次建议内查重，不向外部调用方透露既有私人复盘是否存在。
            key = (row["method"], row["reference"], row.get("matterId"))
            if key in methods:
                invalid("本批有相同出处和内容的方法，请取消勾选重复项。")
            methods.add(key)
        elif kind in ("task", "task_update"):
            if kind == "task":
                values = row
                pk = row.get("existingId")
            else:
                values = {**row["before"], **row["changes"]}
                pk = row["taskId"]
            key = row["title"], values.get("matterId"), values.get("dueDate")
            if key in keys or (pk is not None and pk in task_ids):
                invalid("本批有重复待办或对同一条待办执行多次操作，请调整后重新预览。")
            keys.add(key)
            if pk is not None:
                task_ids.add(pk)


def preview(rows, *, confirming=False, indices=None):
    """校验本次预览的原有事项、待办去重结果和周报版本。只保留关联记录的摘要。"""
    baseline, warnings = [], []
    for offset, row in enumerate(rows):
        index = 1 + (indices[offset] if indices is not None else offset)
        if row["kind"] == "task_update":
            from .agent_task_updates import preview as update_preview
            try:
                snapshot, note = update_preview(row)
            except Conflict as exc:
                if confirming:
                    raise Conflict(f"第 {index} 条调整已失效，请取消勾选该项或请智能体重新核对。") from exc
                raise
            baseline.append(fingerprint(snapshot))
            if note:
                warnings.append(f"第 {index} 条：{note}")
            continue
        matter, existing = None, None
        if row.get("matterId"):
            matter = Matter.objects.filter(pk=row["matterId"]).values().first()
            if not matter:
                if confirming:
                    raise Conflict(f"第 {index} 条的所属事项已不存在，请更换归属或取消勾选。")
                invalid(f"第 {index} 条的所属事项不存在。")
            row["matterTitle"] = matter["title"]
        if row["kind"] == "task":
            existing = Task.objects.filter(
                title=row["title"], matter_id=row.get("matterId"), due_date=row.get("dueDate"),
                repeat=Task.Repeat.NONE,
            ).exclude(status=Task.Status.DONE).order_by("created_at").values().first()
            if existing:
                row["existingId"] = existing["id"]
                warnings.append(f"第 {index} 条将复用未完成待办 #{existing['id']}，不改写原有字段。")
        elif row["kind"] == "report":
            year, number, _, _ = report_parts(row)
            report = WeeklyReport.objects.filter(year=year, week=number).values_list("revision", flat=True).first()
            if row["revision"] != (report or 0):
                if confirming:
                    raise Conflict(f"第 {index} 条周报已有新版，请取消勾选该项或重新提交周报。")
                raise Conflict(f"{row['week']} 周报版本不一致，请先读取当前版本。")
            if report:
                warnings.append(f"第 {index} 条将替换 {row['week']} 已保存周报的标题和全部四段内容。")
        baseline.append(fingerprint([matter, existing]))
    check_overlaps(rows)
    return baseline, warnings


def result(row):
    data = dict(id=row.pk, requestId=row.request_id, status=row.status,
                createdAt=services.iso_datetime(row.created_at), handledAt=services.iso_datetime(row.handled_at),
                results=row.results)
    if row.review:
        # 对外只返回原稿的序号，不向模型回传本人修订的正文和审批凭据。
        accepted = [i + 1 for i in row.review["indices"]]
        total = row.review["total"]
        data["selection"] = dict(total=total, accepted=accepted,
                                 skipped=[n for n in range(1, total + 1) if n not in accepted],
                                 edited=[i + 1 for i in row.review["edited"]])
    return data


def describe(row):
    data = {**result(row), "source": row.source, "actions": row.actions, "warnings": row.warnings}
    if row.review:
        data["review"] = row.review
    return data


def list_item(row):
    """私人复盘内容只在打开建议详情时返回，包括本人修订的版本。"""
    def brief(actions):
        return [dict(kind="method", title="私人复盘 · 待验证") if a["kind"] == "method" else a
                for a in actions]

    data = describe(row)
    data["actions"] = brief(row.actions)
    if row.review:
        data["review"] = {**row.review, "actions": brief(row.review["actions"])}
    return data


def receipt(request_id):
    check_request_id(request_id)
    row = AgentProposal.objects.defer("actions", "baseline", "source", "warnings").filter(request_id=request_id).first()
    if row is None:
        raise NotFound("未找到此请求的提案。")
    return result(row)


def submit(payload):
    source, actions = prepare(payload)
    request_hash = fingerprint(payload)
    with operation():
        existing = AgentProposal.objects.filter(request_id=payload["requestId"]).first()
        if existing:
            if existing.request_hash != request_hash:
                raise Conflict("requestId 已用于其他内容，请为新提案使用新的请求编号。")
            return describe(existing), False
        baseline, warnings = preview(actions)
        row = AgentProposal.objects.create(request_id=payload["requestId"], request_hash=request_hash,
                                           source=source, actions=actions, baseline=baseline, warnings=warnings)
        return describe(row), True


def apply_action(action):
    kind = action["kind"]
    created = True
    if kind == "task_update":
        from .agent_task_updates import apply
        return apply(action)
    if kind == "matter":
        obj = services.create_matter(title=action["title"], priority=action["priority"], next_step=action["nextStep"])
    elif kind == "method":
        # 日期以本人确认当天为准。智能体不能指定验证结果、旧复盘编号或专题关联。
        obj = Review.objects.create(
            title=action["title"], fact=action["fact"], decision=action["decision"], method=action["method"],
            applicability=action["applicability"], reference=action["reference"], matter_id=action.get("matterId"),
            validity=Review.Validity.PENDING,
        )
    elif kind == "log":
        obj = WorkLog.objects.create(content=action["content"], date=date.fromisoformat(action["date"]),
                                     matter_id=action.get("matterId"))
    elif kind == "task":
        obj, created = services.create_task(
            title=action["title"], priority=action["priority"], notes=action["notes"], matter_id=action.get("matterId"),
            due_date=date.fromisoformat(action["dueDate"]) if action.get("dueDate") else None,
            planned_date=date.fromisoformat(action["plannedDate"]) if action.get("plannedDate") else None,
        )
        if (None if created else obj.pk) != action.get("existingId"):
            raise Conflict("待办去重结果已变化，本批未写入。")
    elif kind == "report":
        year, number, title, sections = report_parts(action)
        obj = services.save_report(year, number, title=title, sections=sections, revision=action["revision"])
        return dict(kind=kind, id=obj.pk, created=action["revision"] == 0, week=action["week"], revision=obj.revision)
    else:
        invalid("未识别的操作。")
    return dict(kind=kind, id=obj.pk, created=created)


def signature(row):
    return fingerprint([row.pk, row.request_id, row.created_at, row.source, row.actions, row.baseline, row.warnings])


PREVIEW_SALT = "agent-review-v1"
EDITABLE = {
    "task": {"title", "dueDate", "plannedDate", "matterId", "priority", "notes"},
    "matter": {"title", "priority", "nextStep"},
    "log": {"date", "content", "matterId"},
    "method": FIELDS["method"] - {"kind"},
    "report": {"text"},
    "task_update": set(),
}


def verify(token, salt, expected):
    try:
        if not isinstance(token, str) or len(token) > 500 or not token.isascii():
            raise signing.BadSignature
        signed = signing.loads(token, salt=salt, max_age=900)
    except signing.BadSignature as exc:
        raise PermissionDenied("确认凭据无效或已过期，请重新打开提案。") from exc
    if signed != expected:
        if salt == PREVIEW_SALT:
            raise Conflict("选择、修订稿或关联记录已变化，请重新预览。")
        raise PermissionDenied("确认凭据与所选提案不符，请重新打开。")


def reviewed_actions(row, selection):
    """只对选中行重新校验。去重和关联信息由服务端按修订后的内容重新计算。"""
    if not isinstance(selection, list) or not 1 <= len(selection) <= len(row.actions):
        invalid("请至少选择一项，且不要重复勾选。")
    indices, edited, actions = [], [], []
    today = timezone.localdate().isoformat()
    for item in selection:
        if not isinstance(item, dict) or item.keys() - {"index", "changes"}:
            invalid("选择项只接受原始序号和修改字段。")
        i = item.get("index")
        if type(i) is not int or not 0 <= i < len(row.actions) or (indices and i <= indices[-1]):
            invalid("请选择有效条目，按原顺序提交且不要重复。")
        original = row.actions[i]
        kind = original["kind"]
        changes = item.get("changes", {})
        if not isinstance(changes, dict) or not changes.keys() <= EDITABLE[kind]:
            invalid(f"第 {i + 1} 条包含不允许修改的字段。")
        raw = {k: v for k, v in original.items() if k in FIELDS[kind]}
        action = action_fields({**raw, **changes}, today)
        if any(action.get(k) != raw.get(k) for k in changes):
            edited.append(i)
        indices.append(i)
        actions.append(action)

    baseline, warnings = preview(actions, confirming=True, indices=indices)
    for i, action, current in zip(indices, actions, baseline):
        # 只有本人改选事项、改动匹配键时才允许生成新的关联基线。
        original = row.actions[i]
        reselected = any(original.get(k) != action.get(k) for k in ("matterId", "title", "dueDate"))
        if current != row.baseline[i] and not (i in edited and reselected):
            raise Conflict(f"第 {i + 1} 条的关联记录已变化，请取消该项或重新提交。")
    review = dict(total=len(row.actions), indices=indices, edited=edited, actions=actions, warnings=warnings)
    return review, fingerprint([signature(row), review, baseline])


def decide(row, data):
    if not isinstance(data, dict) or data.get("decision") not in ("preview", "approve", "reject"):
        invalid("请提交审批决定和本次确认凭据。")
    decision = data["decision"]
    fields = {"decision", "token"}
    if decision == "preview" or (decision == "approve" and "selection" in data):
        fields.add("selection")
        if decision == "approve":
            fields.add("previewToken")
    if set(data) != fields:
        invalid("请按当前选择重新预览，再提交审批决定。")
    if row.status != Status.PENDING:
        raise Conflict("此提案已处理，不能再次确认。")
    verify(data["token"], SALT, signature(row))

    if "selection" in fields:
        review, digest = reviewed_actions(row, data["selection"])
        if decision == "preview":
            return {**review, "previewToken": signing.dumps(digest, salt=PREVIEW_SALT)}
        verify(data["previewToken"], PREVIEW_SALT, digest)
        row.review = review
        actions = review["actions"]
    elif decision == "approve":
        # 已打开的旧页面仍可确认未修订的原有动作，不能用它执行待办调整。
        if any(a["kind"] in ("task_update", "method") for a in row.actions):
            invalid("待办调整和私人复盘须先查看预览，请刷新工作台。")
        baseline, _ = preview(row.actions, confirming=True)
        if baseline != row.baseline:
            raise Conflict("关联事项或待办已变化，未写入本批建议。请驳回后重新提交。")
        actions = row.actions

    if decision == "approve":
        row.results = [apply_action(action) for action in actions]
        row.status = Status.APPROVED
    else:
        row.status = Status.REJECTED
    row.handled_at = timezone.now()
    saved = AgentProposal.objects.filter(pk=row.pk, status=Status.PENDING).update(
        status=row.status, handled_at=row.handled_at, results=row.results, review=row.review,
    )
    if not saved:
        raise Conflict("提案状态已变化，本批未写入。")
    return describe(row)


@api_view(["GET", "POST"])
def proposals(request):
    if request.method != "POST":
        if request.query_params.get("summary") == "1":
            return Response({"pending": AgentProposal.objects.filter(status=Status.PENDING).count()})
        rows = AgentProposal.objects.defer("baseline", "request_hash").order_by("-id")
        return Response({"results": [list_item(row) for row in rows]})
    data, created = submit(request.data)
    return Response(data, status=201 if created else 200)


@api_view(["GET", "POST"])
def proposal(request, pk):
    if not 0 < pk <= MAX_ID:
        invalid("提案编号无效。")
    origin = request.headers.get("Origin")
    if (request.method == "POST" or origin) and origin != f"{request.scheme}://{request.get_host()}":
        raise PermissionDenied("请从本机工作台打开提案并确认。")
    with operation():
        row = AgentProposal.objects.select_for_update().filter(pk=pk).first()
        if not row:
            raise NotFound("提案不存在。")
        if request.method != "POST":
            token = signing.dumps(signature(row), salt=SALT) if row.status == Status.PENDING else None
            return Response({**describe(row), "token": token})
        return Response(decide(row, request.data))
