"""从原有来源快照读取明确线索。不改原文，不重新生成行动。"""
import re
from hashlib import sha256

# 仅为识别和预填标题移除行首标记，原始引用始终含消息头。
STAMP = re.compile(
    r"^[\[【]?(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}[ T]+)?"
    r"(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?[\]】]?\s*"
)
PREFIX = re.compile(
    r"^(?:[-*•]\s*|\d+[、.)]\s*|(?:会议摘要|会议纪要|摘要|小结|我|本人)[：:]\s*|【(?:摘要|会议纪要)】\s*)+"
)
HEADINGS = {
    "waiting": "等反馈|待反馈|等回复|待回复|等待反馈|等待确认|等待",
    "decision": "待我决定|等我决定|待决定|待决策|需决策|待拍板|需拍板|待定事项",
    "risk": "风险|风险点|风险提示|风险事项|阻塞|阻碍|卡点|受阻",
    "progress": "进展|最新进展|工作进展|进度|进度更新|已完成|完成情况",
    "reference": "参考资料|参考链接|参考|资料|附件|备查|文件链接",
}
LABELS = {word: category for category, words in HEADINGS.items() for word in words.split("|")}
HEADING = re.compile(r"^(?:【|\[)?(" + "|".join(LABELS) + r")(?:】|\]|[：:])\s*[：:]?\s*")
# 只对明确的提问式决策、等待答复、交付风险、状态变化及资料提示做建议。
PATTERNS = (
    ("decision", re.compile(r"待(?:我|本人)?(?:决定|决策|拍板|定夺)|(?:等|需|需要|请)我(?:决定|决策|拍板|定夺)"
                            r"|(?:需要|需)(?:决定|决策|拍板)是否|是否.{1,32}(?:待定|待确认|需我确认)")),
    ("waiting", re.compile(r"(?:等(?:待)?|待).{0,24}(?:反馈|回复|答复|回信|回执|确认|补充|提供|审批)"
                           r"|(?:尚未|还没|仍未|未收到).{0,20}(?:反馈|回复|答复|回执|确认)")),
    ("risk", re.compile(r"(?:存在|有|面临).{0,20}风险|(?:可能|预计|恐怕|将|已)(?:会)?(?:延期|延误|逾期|超期|超时)"
                        r"|受阻|被阻塞|卡在|无法按时|来不及交付|赶不上截止")),
    ("progress", re.compile(r"已(?:经)?(?:完成|提交|交付|发出|发送|落实|解决|通过|更新|修复|上线|验收|确认|归档|反馈|回复)"
                            r"|(?:完成|进度)(?:了|达到)?\s*\d{1,3}[%％]|正在(?:处理|推进|核对|整理|复核)")),
    ("reference", re.compile(r"供(?:大家)?参考|仅供参考|留作(?:资料|参考|备查)|详见附件|参考链接|资料见附件")),
)
NEGATED = re.compile(
    r"暂无|无需|不用|不必|不再|取消|作废|撤回|没有.{0,12}风险|无.{0,4}风险|不存在.{0,8}风险"
    r"|风险已(?:解除|消除|关闭|排除)|(?:不会|未|并未)(?:延期|逾期|超时)|尚未完成"
)


def classify(quote):
    text = PREFIX.sub("", STAMP.sub("", PREFIX.sub("", quote))).strip()
    heading = HEADING.match(text)
    if heading:
        body = text[heading.end():].strip()
        if not body or body in ("无", "无变化", "没有", "无新增") or NEGATED.search(body):
            return None
        return LABELS[heading[1]], body
    if len(text) < 4 or NEGATED.search(text):
        return None
    for kind, pattern in PATTERNS:
        if kind != "decision" and (text.endswith(("?", "？", "吗")) or "是否" in text):
            continue
        if pattern.search(text):
            return kind, text
    return None


def source_signals(source):
    # 与 Clue 的分句边界一致，包含已转待办或忽略的行动，避免重新进入另一条队列。
    actions = {(c.line, c.quote) for c in source.clues.all()}
    for line, raw in enumerate(source.content.splitlines(), 1):
        for index, fragment in enumerate(re.split(r"[。;；]", raw)):
            quote = fragment.strip()
            if not quote or (line, quote) in actions:
                continue
            match = classify(quote)
            if match:
                category, title = match
                # 同一行的重复句也可独立确认。分类与展示文案变化不会改变键。
                token = f"{source.pk}\0{source.fingerprint}\0{line}\0{index}\0{quote}"
                yield dict(sourceId=source.pk, line=line, quote=quote, category=category,
                           key=sha256(token.encode()).hexdigest(), title=title[:300])


def signal_count(source):
    return sum(1 for _ in source_signals(source))
