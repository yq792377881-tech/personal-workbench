# 个人工作台

在本机安排每天的待办和日程，跟踪周期目标、项目交付与责任方进度，把复盘整理成可复用的方法。当前版本为 **v3.4**，代码在 [v2/](v2/)。根目录的 `start.sh` 启动旧版 v1.1。

## 快速开始

- **Windows 10 / 11 x64**　下载安装包后双击 `Setup.exe` 结尾的文件。工作台在 [本机 58112 端口](http://127.0.0.1:58112/#/today) 打开。详见[使用说明](v2/windows/guide.txt)与[离线包构建方法](v2/windows/README.md)。
- **macOS**　安装 uv 和 Node.js 22.12+ 后，在仓库根目录执行 `cd v2 && ./start.sh --open`。只想试用可改用 `cd v2 && ./start.sh --demo --open`。详见[启动和常驻服务](v2/README.md#从哪个入口打开)。
- **Agent**　Windows 安装版带有离线规则助手。从源码运行时请先[安装 MCP 依赖](v2/README.md#项目配置和验证)。按需添加自己的外部服务。

首次运行会在本机创建独立数据库。个人记录、密钥和连接配置保存在使用者自己的电脑上。工作台没有登录验证，请勿将端口转发到网络。

## 功能与本机入口

下列本机链接使用 macOS 日常版的默认端口 `58102`。

[打开个人工作台](http://127.0.0.1:58102/#/today)　·　[问 Agent](http://127.0.0.1:58102/#/today?ask=1)　·　[MCP 连接管理](http://127.0.0.1:58102/#/agent?view=connections)　·　[操作动图](docs/workbench-v2/verification-v3.0/personal-island.webp)

**v3.4**　工作台把长期分类统一称为「工作领域」，待办、工作线、周期目标和项目交付在今日页汇总。完成当天行动后显示「今日待办已完成」，真正到期的跟进、复查、交付和排程风险仍单独保留。详见[今日跟进说明](v2/README.md#在今日跟进项目与规划)。

**v3.2**　[人员与群组](http://127.0.0.1:58102/#/projects?view=directory)可登记常用人员、协作单元，整组选入交付清单。名录中的删除可恢复，原交付保留。

**v3.1**　[项目管理](http://127.0.0.1:58102/#/projects)支持按人员和协作单元分别交办、核对回件与跟踪延期。在周期目标中选择本期所需的交付，每份只登记一次。详见[操作说明](v2/README.md#项目管理与协作交付)。

**v3.0**　顶栏可以发起问答、提取待办、智能排序和复盘提炼。默认本机助手使用规则，生成式问答可选本机 Qwen3，全程无需 Codex CLI。支持插单推演、收工回放和选中文字后直接操作。详见[使用与验收](docs/workbench-v2/Personal.md)。

**日常入口**　[打开今日](http://127.0.0.1:58102/#/today)，点击首页的地球时钟，查看本周的安排和可用空档。按 `⌘ K` 或 `Ctrl K` 输入「专注 37」，按回车预设时长，确认后开始。可查看[浏览器动图](docs/workbench-v2/verification-v2.25/orbit-demo.webp)和[日程时钟说明](docs/workbench-v2/Orbit.md)。Mac 登录后自动运行，日常数据在 `~/Library/Application Support/LabWorkbench-v2/data/`，详见 [v2 常驻服务与备份](v2/README.md)。

**消息与智能体**　[收集箱流程](docs/workbench-v2/Inbox-Flow.md)支持把转出的企业微信消息、会议纪要或本地文本交给本机检查，也可单独让智能体提取本人承诺。智能体没有登录时可以复制请求到已有对话，粘回答复后先校验原文引文，再进入待核对建议。确认后可直接带入规划。

**今日工作**　[查看当前首页](docs/workbench-v2/verification-v3.3/today.png) · [项目和规划跟进](docs/workbench-v2/verification-v3.3/progress.png)。在原页核对前置，排入后可直接定位到日程。详见[今日操作与验收](docs/workbench-v2/Today-Flow.md)。

**新版试用**　从 [v2.25 日程时钟与命令面板](docs/workbench-v2/Orbit.md)、[v2 使用说明](v2/README.md) 了解可用范围，或在访达中双击 [演示工作台.command](v2/演示工作台.command)。要保留记录请使用 [启动工作台.command](v2/启动工作台.command)。两个入口均独立于旧版数据。

**智能体协作**　在当前项目根目录打开 Codex 对话，输入「$lab-workbench 这周有哪些工作已完成、哪些还需要跟进？只输出总结」。需要记入工作台时可让它提交待办、事项、日志、周报，或提议调整已有待办。到[Agent 中心](http://127.0.0.1:58102/#/agent)逐条选择，按需修订后[预览确认](v2/agent-approval.png)。见[使用方法](v2/README.md#在-codex-里使用工作台)和[协同协议](docs/workbench-v2/Agent-Protocol.md)。

**从笔记留下方法**　在[笔记引用](http://127.0.0.1:58102/#/knowledge)跨笔记选择依据，直接带入复盘或复制请求给项目对话。建议获准后先存入[私人复盘](http://127.0.0.1:58102/#/review)，有实践依据再验证，供相关待办回看。原 Markdown 和 Obsidian 库保持只读。

完整设计见 [PRD v3.4](Product-Spec-v2.md)、[功能清单](docs/workbench-v2/Features.md)和[变更记录](Product-Spec-CHANGELOG.md)。新版围绕今日、收集箱、规划、任务管理、项目管理、复盘与知识、汇报与成果七个功能区展开。打开[待办列表](v2/dependencies.png)可查看哪些工作能推进，哪些在等前置。

从[今日风险与提醒](http://127.0.0.1:58102/#/today?check=1)核对跨领域阻塞、错过的安排、到期跟进和协作交付。普通会议决议和远期依赖会进入可选建议，不会制造紧急感。可以在[决策与跟进](http://127.0.0.1:58102/#/attention)并排比较方案，登记[下一次会议](http://127.0.0.1:58102/#/meetings)时可选取上次未结的行动。

在今日清单行末点「⋯」打开[工作关系与影响](v2/trace.png)，沿着前后置待办查找阻塞原因。在[笔记引用](http://127.0.0.1:58102/#/knowledge)查找原句并对照相近段落。在[阶段汇报](http://127.0.0.1:58102/#/digest)按月、季、年或专题选材，核对后下载 Markdown。

按[菜单栏助手说明](v2/README.md#mac-快捷记录和误删恢复)构建并打开 `工作台助手.app` 后，可从 Mac 菜单栏快速记录。误删待办、事项和日志后到[回收站与备份](http://127.0.0.1:58102/#/safety)找回。常驻服务会为已有记录保留最近 14 份每日快照。

将已有工作领域放入[项目](http://127.0.0.1:58102/#/projects)后，可以集中核对里程碑、风险和成果。从[看板](http://127.0.0.1:58102/#/board)调整状态，在[月历](http://127.0.0.1:58102/#/board?view=month)分别看执行日和截止日。

[收集箱](http://127.0.0.1:58102/#/inbox)可将转出的消息和会议纪要整理为明确行动、等反馈、待决策、风险、进展和参考资料。今日清单可[手动排序](v2/order.png)、[设置提醒](v2/reminder.png)，完成后可[记录成果](v2/outcome.png)。

在待办编辑弹窗可[复制为新待办](v2/copy.png)。收集箱遇到部分[相近表述](v2/similar.png)时并排展示原文，逐条勾选后再决定如何处理。

在工作台按 `⌘ K` 打开[搜索与命令](v2/commands.png)，在今日和待办可[多选并修改](v2/bulk-edit.png)。可从[首页设置](v2/home-settings.png)选择每天先看的清单。选好事项后按 `T` 新建待办、`B` 批量录入或 `N` 记日志，弹窗会带入当前事项。

下文是根目录中 [v1.1](Product-Spec.md) 的使用说明。这款工作台供个人在本机记录工作、跟踪事项和编写周报。

## 启动

```sh
./start.sh
```

然后在浏览器打开 <http://127.0.0.1:58100/>（建议设为固定标签页）。

首次运行会自动装后端依赖、构建前端、建库；之后再运行只是起服务。改了前端代码用 `./start.sh --build` 重新构建。

- 数据都在 `data/` 下：`db.sqlite3` 是全部数据，`secret_key` 是首次启动自动生成的密钥。备份就是复制 `db.sqlite3`。
- 服务只监听 `127.0.0.1`，别的设备访问不到，也不需要登录。
- 端口可用环境变量改：`WORKBENCH_PORT=58101 ./start.sh`。

## 快捷键

| 按键 | 作用 |
|---|---|
| `n` | 聚焦顶栏的快速记录框（回车保存，Shift+回车换行） |
| `/` | 打开搜索面板 |
| `Esc` | 退出输入框或关闭搜索面板 |

## 旧版手工命令行

下列命令会直接访问 v1 库，保留给本人手工使用。新版智能体请使用项目技能和 `./v2/wb agent` 受限入口。

```sh
./wb info                                  # 各取值范围和当前数量
./wb matter list --status active           # 事项列表；--stale-days 7 看超过 7 天没动静的
./wb task add --title "提交 12 月成本分析" --due 2026-12-20
./wb task list --filter overdue
./wb log add --text "交付时效会：11 月平均 4.2 天" --matter 1
./wb report draft --week 2026-W51          # 按规则算的初稿，纯文本
./wb report show --week 2026-W51           # 当前内容和 revision
./wb report save --week 2026-W51 --file /tmp/weekly.md --revision 3
```

约定：退出码 `0` 成功；`1` 被拒绝（标准错误一行 `wb <命令>: <错误码>: <说明>`，错误码有 `unknown-matter`、`unknown-task`、`unknown-log`、`invalid-repeat`、`stale-report`）；`2` 参数或输入错误，什么都没写入。写命令返回写入后的完整对象。没有删除命令。新版的[项目技能](.agents/skills/lab-workbench/SKILL.md)不使用这些命令。

## 开发

```sh
# 后端（http://127.0.0.1:58100）
cd backend
uv run manage.py runserver 127.0.0.1:58100

# 前端热更新（http://127.0.0.1:5180，/api 代理到 58100）
cd frontend
npm run dev
```

## 测试

```sh
cd backend && uv run manage.py test apps.tracker    # 58 个接口与命令行测试
cd frontend && npm test && npm run typecheck         # 9 个格式化工具单测 + 类型检查
```

## 目录

```
backend/
  config/             Django 配置与入口
  apps/tracker/       唯一的一个应用
    models.py         事项、待办、日志、变动记录、周报
    services.py       业务规则：编号、重复规则、变动记录、今日页数据、搜索、周报汇总与保存
    serializers.py    接口字段（驼峰命名）与校验
    views.py          接口：/api/matters|tasks|logs|today|search|meta|reports/
    wb.py             命令行 wb 的实现（和接口共用 services）
    tests*.py         接口、规则、周报、命令行测试
frontend/
  src/
    App.tsx           外壳：左侧导航、顶栏、快捷键、页面切换
    api.ts            接口封装与重新取数
    router.ts         hash 路由（#/today、#/logs、#/tasks、#/matters、#/matters/12、#/report）
    format.ts         日期、周次、周报纯文本等格式化函数
    components/       快速记录栏、搜索面板、待办抽屉、事项抽屉
    pages/            今日、日志、待办、事项、事项详情、周报
wb                    命令行入口（转给 backend/apps/tracker/wb.py）
skill/lab-workbench/  新版项目技能源文件
start.sh              一条命令启动
install-skill.sh      恢复本项目 .agents/skills 下的技能，不安装到全局
codex-workbench       为本次项目 Codex CLI 会话启用工作台 MCP
data/                 本机数据（不进版本库）
```
