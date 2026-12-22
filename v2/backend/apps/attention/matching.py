"""提取行动的日期依据，仅在分组建议中对照少量句首近义词。"""
import calendar
import re
import unicodedata
from collections import defaultdict
from datetime import date, timedelta

WHEN = (
    r"(?:今天|今日|明天|明日|后天|月底|本月底|(?:本|这|下)?(?:周|星期)[一二三四五六日天]"
    r"|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?!\d))"
)
DATE = (
    rf"(?:截止(?:日期|时间|日)?(?:为|到|至)?|截至|最迟|于|在)?[：: ]{{0,4}}({WHEN})"
    r"(?:[ ]{0,3}(?:上午|下午|晚上)?[ ]{0,3}\d{1,2}[：:]\d{2})?(?:之前|前|截止|下班前)?"
)
PREFIX = re.compile(rf"^{DATE}[，, ]*")
SUFFIX = re.compile(rf"[，,（( ]*{DATE}[）)]?$")
# 只识别带完整年月日和时间的消息头，避免将发送时间读成截止日期。
STAMP = re.compile(
    r"^[\[【]?(?P<day>\d{4}[-/.]\d{1,2}[-/.]\d{1,2})[ T]+"
    r"(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?[\]】]?\s+(?=我|本人)"
)
LEADING_ACTIONS = {
    "核对": "核对", "核实": "核对", "复核": "核对",
    "汇总": "汇总", "汇集": "汇总",
    "发送": "发送", "发出": "发送",
}
UNCERTAIN = re.compile(
    r"[不未无勿否吗呢?？]|别再|暂缓|取消|撤销|作废|怎么|如何|什么|何时|哪里|哪个|为什么"
    r"|审批|审核|核准|批准|报批|签批|批复|送审|签字|签发|授权|驳回|盖章"
)
CLOCK = re.compile(r"(?:上午|下午|晚上)?[ ]{0,3}\d{1,2}[：:]\d{2}")


def parse_day(token, anchor):
    try:
        nums = [int(n) for n in re.findall(r"\d+", token)]
        if len(nums) == 3:
            return date(*nums)
        if anchor is None:
            return None
        if nums:
            return date(anchor.year, *nums)
        if token.endswith("月底"):
            return anchor.replace(day=calendar.monthrange(anchor.year, anchor.month)[1])
        if token.endswith(("天", "日")) and token[0] in "今明后":
            return anchor + timedelta(days="今明后".index(token[0]))
        offset = "一二三四五六日天".index(token[-1])
        return anchor + timedelta(days=min(offset, 6) - anchor.weekday() + (7 if token.startswith("下") else 0))
    except (ValueError, OverflowError):
        return None


def evidence(clue):
    title = clue.title.strip()
    token = ""
    match = PREFIX.search(title) or SUFFIX.search(title)
    if match:
        action = (title[:match.start()] + title[match.end():]).strip()
        if action and not (PREFIX.search(action) or SUFFIX.search(action)):
            token = match[1]
            title = re.sub(r"^(?:来|负责|将|会(?!议)|需要|计划|准备)", "", action) if match.start() == 0 else action
    stamp = STAMP.match(clue.quote)
    anchor = parse_day(stamp["day"], None) if stamp else clue.source.source_date
    day = parse_day(token, anchor) if token else None
    return {"topic": title or clue.title, "dateText": token,
            "messageDate": anchor.isoformat() if stamp and anchor else None,
            "suggestedDate": day.isoformat() if day else None}


def topic_key(clue, info):
    topic = info["topic"]
    verb = LEADING_ACTIONS.get(topic[:2])
    if verb:
        # 对象须有至少三个文字或字母。保留编号大小写、数量、单位和全部限定语。
        target = topic[2:].strip()
        if sum(c.isalpha() for c in target) >= 3 and not UNCERTAIN.search(target):
            # 例如 2 月 31 日，不用材料月份替代无效截止日。缺年份时仅校验月日。
            token = info["dateText"]
            if token[:1].isdigit() and not info["suggestedDate"]:
                if info["messageDate"] or clue.source.source_date or not parse_day(token, date(2000, 1, 1)):
                    return clue.pk
            # evidence 提取日期时会移去时刻，不能因此把上午、下午的安排混在一起。
            return verb, target, tuple(clock.strip() for clock in CLOCK.findall(clue.title))
    # 其他表述只按原有的同题规则匹配。
    return " ".join(unicodedata.normalize("NFKC", topic).casefold().split())


def grouped(clues):
    """有明确月份时分开。未标日期的证据只在同题没有多个候选月份时一起提示。"""
    buckets = defaultdict(list)
    for clue in clues:
        info = evidence(clue)
        # 不按截断后的标题判断原文相同。
        key = (topic_key(clue, info), clue.pk if len(clue.title) == 300 else None)
        month = (info["suggestedDate"] or info["messageDate"] or str(clue.source.source_date or ""))[:7]
        if not month and re.match(r"^\d{1,2}月", info["dateText"]):
            month = "--" + info["dateText"].split("月")[0].zfill(2)
        buckets[key].append((month, clue))
    for entries in buckets.values():
        years = defaultdict(set)
        for month, _ in entries:
            if len(month) == 7:
                years[month[-2:]].add(month)
        groups = defaultdict(list)
        for month, clue in entries:
            # 仅有月日的材料可以同月对照。若跨年份则不猜测年份。
            if month.startswith("--") and len(years[month[-2:]]) == 1:
                month = next(iter(years[month[-2:]]))
            groups[month].append(clue)
        if "" in groups and len(groups) == 2:
            unknown = groups.pop("")
            next(iter(groups.values())).extend(unknown)
        yield from groups.values()
