"""从个人原文抽取待办，不依赖 Django 或工作台数据库。"""
import re

from .matching import PREFIX, STAMP, WHEN


EXCLUDED = re.compile(
    r"已(?:经)?(?:完成|处理|提交|安排|解决|发送|交付|关闭|办完|取消|撤回|撤销|做完|转交|确认完毕)"
    r"|取消|作废|不用|无需|不必|不再|不需要|暂缓|改由|交由|转交|委托|指派|别人负责|他人负责|^[-* ]*\[[xX✓]\]"
)
OWN = re.compile(
    r"^(?:我[：:]\s*|(?:本人|我的|个人)(?:待办|行动项?|承诺)[：: ]\s*|"
    r"(?:由)?(?:我(?!们)|本人)(?:来|将|会|要|需要|负责|承诺|计划|准备|需|得|应|负责完成)+[：: ]*|"
    rf"(?:我|本人)(?=(?:在|于|最迟)?{WHEN})|"
    r"(?:我|本人)(?=本周|下周|下班前|[0-9]+[点月:]))"
)
BULLET = re.compile(r"^(?:[-*•]\s*|\d+[、.)]\s*|\[ \]\s*|(?:决议|决定|行动项|待办|会议纪要|例会纪要)[：:]\s*)+")


def candidates(content):
    for line, text in enumerate(content.splitlines(), 1):
        for fragment in re.split(r"[。;；]", text):
            quote = fragment.strip()
            if not quote or EXCLUDED.search(quote) or quote.endswith(("?", "？")):
                continue
            stamp = STAMP.match(quote)
            part = quote[stamp.end():] if stamp else quote
            part = BULLET.sub("", part)
            part = re.sub(r"^(?:我|本人)[：:]\s*(?=我|本人)", "", part)
            part = re.sub(r"^(?:会议决定|本次决定|会议决议|约定|决定)[：:， ]*", "", part)
            prefix = PREFIX.match(part)
            if prefix:
                part = part[prefix.end():]
            match = OWN.match(part)
            if match:
                title = part[match.end():].strip()
            elif prefix and part.startswith("我") and not part.startswith("我们"):
                title = part[1:].strip()
            else:
                continue
            if title:
                title = (prefix[0] if prefix else "") + title
                yield line, quote, title[:300]
