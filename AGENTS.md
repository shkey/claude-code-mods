# Claude Code mods：开发与发布约定

## 1. 认领与隔离

- 每个插件放在 `plugins/<name>/`，独立维护 manifest、README、源码和测试。根 `.claude-plugin/marketplace.json` 只登记插件及来源；目录名、市场条目名与 manifest 名必须一致。
- 从新拉取的 `origin/main` 建独立 Git worktree。一个任务一个 worktree。先声明改动范围和验收条件；不要把其他任务的未提交改动带入本次发布。
- 维护上游插件时，记录上游来源、同步基线和本地差异。保留许可证与致谢。不顺手改写上游文件。

## 2. 开发、调试与运行验收

1. 先记下 `claude --version`。用本机引擎生成的声明核对 mod API，不把其他版本的声明当作运行契约。
2. 从仓库根目录在独立终端启动开发版。只加载被测插件的一个来源；检查是否与已安装的同名副本混用。开发版验证不能代替 Marketplace 安装版验证。
3. 修复缺陷时先写能在旧实现上失败的测试。使用合成输入。不要写入用户会话记录，也不要把用户配置、凭据、真实会话记录或生成的声明和 `tsconfig.json` 提交到 Git。
4. 执行插件测试、市场校验、插件校验和类型检查。界面改动还必须在真实终端复测：空会话、窄窗与宽窗、实际点击、失败路径。涉及历史状态时，分别验证新会话和恢复会话。

```sh
claude --version
claude --plugin-dir ./plugins/prompt-timeline
```

退出独立开发会话后，从仓库根目录运行以下检查。示例插件名按任务替换。类型检查使用上一步生成的声明。

```sh
claude plugin validate .
claude plugin validate plugins/prompt-timeline
claude plugin test plugins/prompt-timeline
(cd plugins/prompt-timeline && bun x --bun -p typescript tsc -p .)
git diff --check
```

### 交互经验

- `prompt-timeline`：会话路径出现时，记录文件不一定已经创建。文件不存在时保持空列表并重试；真正的读取错误要留证据。消息按 ID 寻址，不按预览文本匹配。面板宽度只是请求；用长对话验证点击前目标在视口外、点击后原文进入视口。
- `status-band`：分别检查实时更新和加载既有会话时的状态。标题和统计数据都不能只看新会话。Git History 首次打开后，切到 Prompt Timeline，再点状态带的 `history`。核对历史内容重新可见，已加载页和展开的提交仍保留；滚动位置单独记录。
- `prompt-studio`：先读[开发与验收指南](plugins/prompt-studio/DEVELOPMENT.md)，用户用法更新至[中英文插件指南](plugins/prompt-studio/README.zh-CN.md)和仓库双语首页。用合成混合草稿验证选区、原生撤销、编辑面板复制时原稿不变及失焦回车；不要用 `prompt.fill` 覆盖当前草稿；悬停必须在面板关闭、宽窗停靠和窄窗内联时都实测，图片要看到像素，不以工具响应代证。只支持普通启动与宿主原生 Ctrl+G；不要恢复旧终端代理、草稿导出和编辑交接。旧 `image-preview` 的设置迁移、实际安装与新会话运行须分别核对。

## 3. 版本检查与发布

1. 以**上一份可安装发布**为基准逐个插件比对，不只看这次 Git diff。代码、运行资源、入口、配置契约或依赖变化时，必须在本批发布把该插件的 `.claude-plugin/plugin.json` 版本升高。文档和测试单独变更时不升版；无关插件不陪升。
2. 在审查与推送前核对「变更插件 → 上一发布版本 → 发布版本」。同版本出现不同运行文件时阻止发布，补正确的版本号。不要在市场索引再声明一份版本，也不要靠删除用户缓存补救漏升版。
3. 提交仅含本任务文件。准备推送前再 fetch 并核对主线；只快进推送，不强推。记录提交、发布版本和每项验证结果。
4. 推送后走 Marketplace 更新路径，用**不带 `--plugin-dir` 的新会话**验收。依次确认目录快照、安装范围、安装版本及运行行为。热重载可以用于调试，不作为发布验收依据。

```sh
claude plugin marketplace update claude-code-mods
claude plugin update prompt-timeline@claude-code-mods --scope user
claude plugin list --json
```

### 更新后仍是旧行为

已知案例：`4e34bf2` 把回复跳转合入主线，但 `prompt-timeline` 仍声明 `0.1.0`。市场副本已更新，安装副本没有新代码。补发 `0.1.1`；不靠热重载解决版本遗漏。

- **市场旧**：核对市场来源和拉取的提交。
- **安装旧**：从 `claude plugin list --json` 取得目标插件 ID、范围、版本和 `installPath`。以发布提交中该插件实际分发的运行文件为清单，逐个比较安装目录中的对应文件；把缺失和内容不同分别记录。不要比较生成类型、测试或用户配置。版本相同但运行文件不一致时，先检查是否漏升版；不只看更新命令的退出码。
- **运行旧**：确认新会话使用安装版，没有开发副本或别的作用域覆盖。实测新行为后才宣布发布完成。
- **发布回退**：保留历史。用新提交恢复上一份已知可用的实现，再升一个更高版本；不要把旧内容覆盖进已有版本。

### 交接与清理

交接记录必须区分已提交、已推送、已安装和已在真实终端验收，注明跳过项及原因。清理前逐个核实工作树无改动、提交已入主线、没有本地独有提交。另行确认清理范围；不因一次发布删除其他开发副本。
