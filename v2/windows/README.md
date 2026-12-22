# Windows x64 离线安装包

面向 Windows 10/11 x64 的当前用户安装包。发给使用者的是仓库根目录 `dist/windows/` 内的 ZIP，其中包含安装程序、[使用说明](guide.txt)和安装程序的 SHA-256 校验值。单独的 EXE 与包内文件一致。

## 再次构建

在 macOS 或 Linux 构建机准备 Python 3.11+、Pillow、uv、curl、Node.js 22.12+、npm、Unicode NSIS 3（含简体中文与 Modern UI 2）。如未安装前端依赖，在 `v2/frontend` 执行 `npm ci`。从项目根目录运行以下命令。

```sh
python3 v2/windows/build.py
```

`--output` 指定输出目录，`--python-zip` 可复用已下载的官方 Windows x64 嵌入版 Python。构建器验证对应的 SHA-256，并使用后端和 Agent 锁文件中的版本和哈希值安装 Windows 依赖。更新 Python 或 pywin32 时先核对官方归档及哈希，更新 `build.py` 中的固定版本。分发物未签名，如需签名应在压缩和计算最终校验值之前完成。

## 运行和验收

- 安装器先将文件释放至当前用户程序目录中的临时子目录，运行独立的空库检查，成功后切换程序。程序位置为 `%LOCALAPPDATA%\Programs\PersonalWorkbench\app`，使用者的数据位于 `%LOCALAPPDATA%\PersonalWorkbench\data`。安装包不包含数据库、用户密钥、个人设置、演示库、系统 Agent 凭据或模型权重。
- `runtime\pythonw.exe -IB -X utf8 launch.py` 打开默认浏览器。加 `--background` 后只启动服务，加 `--stop` 后只停止当前会话的工作台。健康检查使用 `http://127.0.0.1:58112/api/health/`。该服务无登录，只供可信的个人电脑使用。
- 请在全新测试用户或独立虚拟机验证安装、首次启动、桌面与开始菜单入口、中文待办、手动和自动备份、内置 MCP 连接、退出、覆盖安装和卸载重装。升级和卸载前后核对数据库、手动备份及密钥。不要在正式数据目录做创建、删除或恢复演练。
- 首次发布在 macOS 的独立 Wine 11 环境运行了 x64 Windows 嵌入式 Python，验证了静默安装、空白库、单实例、中文读写、健康接口、自动和手动备份、MCP 双向调用、覆盖安装、退出、卸载和重装。Chrome 验证了空白首页、记待办与备份校验。未在原生 Windows 桌面验证安装向导、系统托盘、登录自启、默认浏览器关联与第三方 CLI。
