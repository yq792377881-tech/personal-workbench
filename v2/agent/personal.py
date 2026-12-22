"""无需模型的本地 MCP 服务。只接受预览文本，不读工作台数据。"""
from datetime import date
import json
from pathlib import Path
import re
import sys
import unicodedata

from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations

# 与收集箱共用无 Django 依赖的原文识别模块。
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from apps.attention.matching import PREFIX, STAMP, SUFFIX, WHEN, parse_day
from apps.attention.personal_actions import candidates

app = FastMCP("personal-offline", log_level="ERROR")


def extract(data):
    anchor = date.fromisoformat(data["day"]) if data.get("day") else None
    tasks, seen = [], set()
    for sentence in re.findall(r"[^\r\n。；;？?！!]+[。；;？?！!]?", data["excerpt"]):
        if re.search(r"(?:请|让|提醒)我|(?:我|本人)(?:不|没)|[？?]$|我们|是否|可能|如果|建议", sentence.strip()):
            continue
        for _, quote, title in candidates(sentence):
            if len(quote) > 500 or not re.search(r"(?:我(?!们)|本人|个人待办).*\w", quote):
                continue
            stamp = STAMP.match(quote)
            base = parse_day(stamp["day"], None) if stamp else anchor
            dates = re.findall(WHEN, STAMP.sub("", quote))
            deadline = parse_day(dates[0], base) if len(dates) == 1 else None
            # 仅将明确的截止语句当作期限，不用会议时间替代截止日。
            if not re.search(r"截止|最迟|之前|下班前|(?:日|号|天|[一二三四五六])前", quote):
                deadline = None
            if deadline:
                title = (SUFFIX.sub("", PREFIX.sub("", title)).strip(" ，,。!") or title)
            title = " ".join(title.split()).strip("！")
            # 与工作台校验待办候选时的判重口径一致，标题和引文本身仍保留原始写法。
            key = unicodedata.normalize("NFKC", "".join(title.split())).casefold(), deadline
            if not title or key in seen:
                continue
            seen.add(key)
            tasks.append(dict(title=title, quote=quote, dueDate=deadline.isoformat() if deadline else None))
            if len(tasks) == 20:
                return tasks
    return tasks


def minutes(time):
    h, m = time.split(":")
    return int(h) * 60 + int(m)


def order(data):
    windows = []
    for day, ranges in sorted(data["available"].items()):
        for period in ranges:
            start, end = period.split("–")
            windows.append([day, minutes(end) - minutes(start)])
    priority = {"high": 0, "medium": 1, "low": 2}
    ranked = sorted(data["tasks"], key=lambda t: (t["due"] or "9999-12-31", priority[t["priority"]], -t["minutes"]))
    risks = []
    for task in ranked:
        for slot in windows:
            if slot[1] >= task["minutes"]:
                slot[1] -= task["minutes"]
                if task["due"] and slot[0] > task["due"]:
                    risks.append("第 %s 项可能超过截止日" % task["n"])
                break
        else:
            risks.append("第 %s 项没有足够的连续空档" % task["n"])
    return dict(order=[t["n"] for t in ranked],
                reason="先看截止日，再看重要度，同等条件下先给长任务保留连续时间。"
                       "本机规则未解析额外偏好，请在预览中核对。",
                watch="。".join(risks) or "按所选时段初算可容纳这些任务，请核实依赖和实际交付时间。")


def phrases(text):
    return list(dict.fromkeys(p.strip() for p in re.split(r"[\n。！？；]+", text) if p.strip()))


def summarize(data):
    lines = phrases(data.get("excerpt", ""))
    if not lines:
        return "请提供需要整理的原文。本机规则助手可摘录要点和提取行动，如需自由问答请切换到已连接的推理服务。"
    def section(name, matches):
        return name + "\n" + ("\n".join("· " + s[:220] for s in matches[:5]) or "原文中未识别")
    selected = [s for s in lines if re.search("决议|决定|完成|确定|结论|原因|核对|问题|结果", s)]
    risk = [s for s in lines if re.search("延期|延误|阻塞|未完成|尚未|待确认|风险|缺少|异常", s)]
    return "\n\n".join(["本机规则摘录 · 如需按补充指令推理，请切换到已连接的模型",
                         section("材料要点", selected or lines), section("待核实", risk),
                         section("个人行动", [row["title"] for row in extract(data)])])


def review(data):
    notes = phrases(data["excerpt"])
    if not notes:
        raise ValueError("请加入复盘内容。")
    evidence = next((n for n in notes if re.search("发现|原因|由于|依据|判断|结果|因此", n)), notes[0])
    step = next((n for n in notes if re.search("先|核对|确认|采用|做法|重新|检查|补充", n)), None)
    return dict(reason="材料摘录「" + evidence[:260] + "」",
                method="遇到类似情况，先核实「" + evidence[:120] + "」是否仍然成立。\n"
                       + ("复核原做法「" + step[:200] + "」，记录执行前后的差异。" if step else
                          "补记当时的处理步骤、预期结果和实际结果，逐一核对。")
                       + "\n若前提或口径已变化，先复测再复用。",
                watch="本机规则生成的待验证模板。请确认做法、适用条件和可观测的验证结果，不把相关性当作原因。")


@app.tool(annotations=ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=False))
def assist(prompt: str) -> str:
    """本机规则助手。支持原文摘录、行动识别、优先级排序、复盘模板，不调用生成式模型。"""
    if prompt == "请只返回 WORKBENCH_OK，此请求仅用于测试 Agent 推理连接。":
        return "WORKBENCH_OK"
    header, _, material = prompt.partition("\n材料\n")
    data = json.loads(material)
    spec = header.splitlines()[-1]
    if not spec.startswith("{"):
        return summarize(data)
    sample = json.loads(spec)
    if "order" in sample:
        answer = order(data)
    elif "tasks" in sample:
        answer = dict(tasks=extract(data), watch="只识别明确的本人承诺，最多 20 项。未标明截止日的时间请自行核对。")
    elif "method" in sample:
        answer = review(data)
    else:
        return summarize(data)
    return json.dumps(dict(request=sample["request"], **answer), ensure_ascii=False)


if __name__ == "__main__":
    app.run(transport="stdio")
