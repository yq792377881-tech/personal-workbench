# 个人工作台的产品借鉴与取舍

[返回产品需求文档](../../Product-Spec-v2.md)

**设计建议**　让系统先算出今天放得下哪些事，再让本人判断临时插单值不值得挤掉原计划。各工作线共用一份日程和同一条行动记录。复盘时，从行动回到当时的判断和依据，筛选值得下次复用的经验。

下表按使用顺序列出判断依据。中栏来自 2026 年 12 月 16 日核对的官方公开资料，未经登录实测。右栏和文末案例为本产品的设计建议，交付范围以主文档为准。

## 1. 今天先做什么，插单后谁让位

| 产品与出处 | 官方描述的操作 | 建议采用的做法与边界 |
| --- | --- | --- |
| [Sunsama · Daily Planning](https://help.sunsama.com/docs/usage-guides/daily-planning/) | 测试版 Autoplan 接受一句今日重点和限制，结合周目标、规则与日程排计划。在计划旁列出新建和移动的任务，标出拿不准的决定，支持逐项或整次撤销。 | 把「新增、移动、排不下」与原计划并排展示。插单时写明挤掉哪件事、移到何时、有什么风险。确认后才替换计划，关闭预览保留原安排。当天偏好只对当天生效。 |
| [Reclaim · AI Tasks](https://reclaim.ai/features/tasks) | 结合可用时间、会议、优先级和截止日安排任务，可拆为多个时段，冲突后自动调整。 | 先扣掉固定日程和本人锁定的时间，只调整可移动事项。仅拆分允许中断的工作。若连续时间不足，列出缺口，保留截止日和下班时间。 |
| [Things · Scheduling To-Dos](https://culturedcode.com/things/support/articles/2803579/) | 用 When 控制何时开始，用 Deadline 标记最晚完成日，另设提醒。 | 「周三准备、周五截止」改到周四，周五仍是截止日。昨天计划未做的任务可重排，只有超过明确截止日才标逾期。 |

**估时不全时**，参考 [Sunsama 手动规划](https://help.sunsama.com/docs/usage-guides/daily-planning/legacy/) 的容量检查和 [Super Productivity 的估时机制](https://super-productivity.com/docs/explanation/time-estimates/)。例如今日可用 150 分钟，已安排 120 分钟，另有两件未估时。显示「剩余 30 分钟，另有 2 件待估」，避免把未知耗时算成零或承诺全部能完成。

## 2. 多条工作线如何共用一天

| 产品与出处 | 官方描述的操作 | 建议采用的做法与边界 |
| --- | --- | --- |
| [Super Productivity · Today](https://super-productivity.com/docs/explanation/the-today-view/) · [History](https://super-productivity.com/docs/explanation/worklog/) | 今日顺序可单独保存，前几天未完和今天稍后各自收起。历史按任务、日期、时长汇总，包含已归档任务。 | 今日跨工作线排列，每项标明归属。切换到经营分析线可查看本月目标、未解决问题与下一步。历史保留跨日进展，未记录时长显示未知。 |
| [NotePlan · Project Notes and Backlinks](https://help.noteplan.co/article/63-part-3-project-notes-and-backlinks) · [Reviewing Daily Notes](https://help.noteplan.co/article/140-workflow-for-reviewing-daily-notes) | 项目笔记中的任务排期后，指定日期的日记出现引用，可以直接勾选或返回项目。复查昨日任务时自行决定移到今天、改期或取消。 | 今日、工作线和复盘引用同一条行动。在今天勾选后，工作线同步完成，周复盘只计一次。跨天保留原计划和调整记录。 |
| [Things · Repeating To-Dos](https://culturedcode.com/things/support/articles/2803564/) | 支持按日历周期重复或在上次完成后间隔一段时间再出现，模板可生成独立任务或项目。 | 「每月经营分析」按月建独立记录。「改进执行后两周验证」从实际执行日计算。调整下月清单时保留往期原貌。 |

## 3. 一句话如何变成可复用的经验

| 产品与出处 | 官方描述的操作 | 建议采用的做法与边界 |
| --- | --- | --- |
| [Joplin · To-dos](https://joplinapp.org/help/apps/to-dos/) · [Link to note](https://joplinapp.org/help/apps/link_to_note/) | 支持行内清单、笔记和待办互转，可在正文中搜索并插入笔记链接。 | 允许先存一句话，稍后补工作线和日期。一段记录涉及多个动作时，选段提取，保留原文和出处。 |
| [Sunsama · Shutdown](https://help.sunsama.com/docs/usage-guides/daily-highlights/) · [Weekly Planning and Review](https://help.sunsama.com/docs/usage-guides/weekly-objectives/weekly-planning/) | 日末回看完成与未做事项，调整摘要、补反思。周末按目标查看投入和进展，再选择结转事项。 | 从原计划、插单和实际结果生成私人草稿。重点追问「哪个判断变了」「下次怎么验证」。只将选中的后续行动放回计划，省去分享和发布。 |
| [Obsidian · Daily notes](https://obsidian.md/help/plugins/daily-notes) · [Internal links](https://obsidian.md/help/links) · [Backlinks](https://obsidian.md/help/plugins/backlinks) | 按日打开或新建同一篇笔记，支持模板、Markdown 链接与双链，区分明确链接和仅在正文中提及。 | 复用已有库和链接习惯。先预览目标路径、拟写内容和相似笔记，再由本人确认。保留来源、适用范围和验证时间。相似标题仅供核对，避免误合并或覆盖。 |

## 4. 用一次月度经营分析检验设计

以下为虚构情境，具体指标口径需依据实际报表核实。

1. **捕获疑点。** 录入「本月成本上升，收入下降，先核对两张表的月份」。保存原话，建议关联经营分析工作线。把「数据期间可能错位」标为待验证假设。
2. **确认插单。** 今天还剩 14:00–16:30，第一小时原排「整理月报」，15:00–16:00 已锁定，最后半小时空闲。插入一项 14:30 前必须完成的 30 分钟紧急核对。若月报整理允许拆分，预览建议 14:00 先核对，14:30 和 16:00 各整理半小时。若月报须连续完成，提示缺少连续 60 分钟的时段。放弃重排后，核对事项仍可在收集箱找回。
3. **跟踪改进。** 在同一条记录中核对数据来源、统计月份、纳入范围和排除条件。若证实期间错位，保存依据、修正后的比较结果和仍未解释的差异。把「下月出表前核对期间」列入下一次分析清单，届时记录验证结果。
4. **复用经验。** 复盘时挑选「跨表比较前核对统计期间」生成 Markdown 草稿，链接本次依据和下次检查项。下月打开经营分析时能直达原笔记，并据新证据判断这条经验是否适用。
