# Claude Code 终端插件集

[English](README.md) · **简体中文**

[快速安装](#快速安装) · [更新与卸载](#更新与卸载) · [常见问题](#常见问题) · [参考资料](#参考资料)

按使用场景选插件。每个插件都可以独立安装、配置、升级和卸载。想加入新 mod 或并行维护现有插件？从[开发指南](CONTRIBUTING.md)开始。

## 产品分组

| 产品组 | 插件与用法 | 适合做什么 | 安装后从哪里打开 |
| --- | --- | --- | --- |
| Prompt Composer | [Prompt Studio · 输入增强](#输入增强) | 全选草稿、编辑长文本和预览附件 | F6 全选，Ctrl+X 后按 E 编辑 |
| Prompt Composer | [Turn Compass · 回顾与下一步](#回顾与下一步) | 回顾本轮进展、按需生成下一步建议并填入草稿 | 输入 `/compass demo` 试用 |
| Session Cockpit | [Status Band · 状态栏](#状态栏) | 查看上下文用量、Token、工具活动和 Git 状态 | 输入框上方自动显示 |
| Session Cockpit | [Prompt Timeline · 提问时间线](#提问时间线) | 在当前会话里定位某次提问、回复或工具调用 | 右侧面板或 `/prompt-timeline` |
| Session History | [Resume Lens · 会话回览](#会话回览) | 搜索历史会话，恢复前预览最后一轮问答、模型、上下文和涉及的文件 | 输入 `/resume-lens` |

产品分组只是文档和安装建议，不是运行时依赖。`turn-compass` 可能把对话摘录发送给独立模型并产生费用；其他插件的常规本地 UI 功能不调用模型。

**适用环境**：支持 mods 的 Claude Code 交互式终端。Prompt Studio、Turn Compass 的终端交互和 Resume Lens 在 Claude Code 2.1.358 上验证，其他两个插件在 2.1.332 上验证。这些是测试版本，不是最低版本要求。

## 快速安装

以下 `claude plugin` 命令在**系统终端**执行，安装范围为当前用户。以 `/` 开头的命令在 **Claude Code 对话输入框**执行。

### 第一步：添加市场

第一次使用本仓库时运行一次：

```sh
claude plugin marketplace add shkey/claude-code-mods --scope user
```

已经添加过市场的用户不必重复添加。若已安装本市场的 Image Preview，刷新前先按[迁移步骤](plugins/prompt-studio/README.zh-CN.md#从-image-preview-迁移)记录原作用域、启用状态和浮窗选项。若用的是 Better Claude 的副本，启用 Studio 前请[停用旧副本](#输入增强)。找不到新插件时刷新目录：

```sh
claude plugin marketplace update claude-code-mods
```

### 第二步：按组合安装

**输入增强**

```sh
claude plugin install prompt-studio@claude-code-mods --scope user
```

**输入增强 + AI 建议**

```sh
claude plugin install prompt-studio@claude-code-mods --scope user
claude plugin install turn-compass@claude-code-mods --scope user
```

**当前会话观测与导航**

```sh
claude plugin install status-band@claude-code-mods --scope user
claude plugin install prompt-timeline@claude-code-mods --scope user
```

**历史会话恢复**

```sh
claude plugin install resume-lens@claude-code-mods --scope user
```

只想安装一个插件时，运行对应的一行即可。

### 第三步：重新启动 Claude Code

在要使用的项目目录下启动新会话。使用市场安装版时，不要再用 `--plugin-dir` 加载同名开发副本。

建议在 Claude Code 的配置菜单中选择全屏终端布局。提问时间线和图片悬停需要该布局，会话回览也能用它显示完整窗口。

```text
/config
```

从 Prompt Studio `0.3.3` 起，附件栏不再固定排在 Status Band 前面。同时使用多个插件时，请按附件标签找到预览入口，无需调整安装顺序。

## 会话回览

在有历史记录的项目中打开会话列表。单击会话只切换预览，按 **r** 才会恢复选中的会话。

```text
/resume-lens
```

如果只记得上次在 `main` 分支讨论过分页，可以直接带上两个搜索词：

```text
/resume-lens 分页 main
```

| 操作 | 用途 |
| --- | --- |
| **j / k** 或点击 | 向下 / 向上选择会话，或直接选中一项 |
| **1 / 2 / 3** | 切换概览、最近问答和工具活动 |
| **/** | 搜索已加载的预览，包括标题、问答片段、分支、模型、文件路径和会话 ID |
| **m / f** | 加载更早的会话 / 补读选中会话的完整文件 |
| **? / q** | 查看快捷键帮助 / 关闭面板 |

宽度达到 94 列时，左侧滚动切换会话，右侧滚动浏览预览。窄窗按 **v** 在列表和详情间切换。大文件先显示首尾片段，进入「对话」会自动补读。上下文是最近一次请求的估算值，不是累计用量。

插件只列出当前项目记录目录中的其他会话，搜索不是全量全文检索。跨工作树查找或重命名时，仍可使用原生 `/resume`。更多示例见 [Resume Lens 中文指南](plugins/resume-lens/README.md)。

## 提问时间线

在当前会话里点击右侧的提问即可跳到原文。点击「回复」查看回答；如果一轮有多段回复，先点「回复 N」再选具体片段。点击「工具 N」可以定位工具调用。空间不足时，先点「详情」。

关闭面板后，可以手动重新打开：

```text
/prompt-timeline
```

在 Claude Code 2.1.332 的全屏布局中，终端宽度达到 144 列时面板自动打开，110 至 143 列时可手动打开。低于 110 列或使用经典布局时，该版本不显示时间线。

如果只需要提问和回复，打开配置，关闭 **Show tool buttons** 并重启：

```text
/plugin configure prompt-timeline@claude-code-mods
```

会话压缩后，时间线可能仍列出已不在主视图里的旧消息。无法跳转时，按 **Ctrl+O** 查看压缩摘要，或按提示查看本地记录。详见 [Prompt Timeline 说明（英文）](plugins/prompt-timeline/README.md)。

## 状态栏

状态栏会显示在输入框上方。点击带箭头的行可展开工具、文件、权限或子代理详情。点击 Git 行的 **history**，或运行以下命令查看提交历史：

```text
/status-band git
```

按需选择一条命令调整显示。下列命令依次用于查看排列顺序、隐藏工具行、恢复工具行、展开和折叠详情：

```text
/status-band order
/status-band hide tools
/status-band show tools
/status-band expand
/status-band collapse
```

没有 Git 时只省略 Git 行。统计项显示 `—` 表示没有可用数据，不代表零。共享屏幕前，注意工具目标和文件路径是否适合展示。详见 [Status Band 指标和配置（英文）](plugins/status-band/README.md)。

## 回顾与下一步

Turn Compass 默认不调用模型。安装后在新会话中先试长文本示例：

```text
/compass demo long
```

全屏下悬停候选可预览，点「示例 +」展开全文。点候选只填入草稿，不会发送；已有文字时保留原稿。

需要真实回顾时，建议先用按需模式。正常提问后，点击「生成回顾与下一步」才发起请求：

```text
/compass manual
```

自动模式用 `/compass on`，关闭用 `/compass off`。生成会将对话摘录交给独立模型，默认 Haiku 5.5，可能产生费用。默认每次加载最多调用 20 次，可用 `/compass stats` 查看用量。详见 [Turn Compass 安装、语言和模型配置](plugins/turn-compass/README.md)。

## 输入增强

**F6** 或 **Ctrl+X 后按 S** 全选草稿；**Ctrl+X 后按 E** 打开多行编辑缓冲或附件浏览器。已有文字时，先点编辑区确认焦点再输入；面板只复制修改，不自动覆盖草稿。

在全屏终端把鼠标移到文本或图片标签上可以速览，移开即收起。混合草稿中，点击标签打开完整预览，**‹ / ›** 按草稿顺序切换文本和图片；只有图片时，点击标签在桌面查看器中打开已验证的预览副本；SSH 或没有支持的查看器时，改在终端面板中预览。

安装后正常启动 Claude Code 即可。如果插件拿不到折叠块原文，关闭面板后按 **Ctrl+G**，在自己配置的外部编辑器里查看或修改整稿。悬停和点击预览都不会自动导出草稿或调用模型。

如果已安装来自 Better Claude 市场的同名副本，可先停用它。这不会卸载旧副本：

```sh
claude plugin disable image-preview@better-claude --scope user
```

默认允许使用桌面浮窗。如果希望只在终端里预览，打开配置并关闭 **Preview in a window**：

```text
/plugin configure prompt-studio@claude-code-mods
```

SSH 不打开远端桌面窗口。已安装旧版 Image Preview 的用户请看[迁移说明](plugins/prompt-studio/README.zh-CN.md#从-image-preview-迁移)，不要仅靠更新市场判断安装成功。维护者请看[开发与验收指南](plugins/prompt-studio/DEVELOPMENT.md)。

## 更新与卸载

**更新**：先刷新市场，再更新已安装的插件。以 Resume Lens 为例：

```sh
claude plugin marketplace update claude-code-mods
claude plugin update resume-lens@claude-code-mods --scope user
```

其他插件按需执行对应行。更新完成后重新启动 Claude Code。

```sh
claude plugin update prompt-timeline@claude-code-mods --scope user
claude plugin update status-band@claude-code-mods --scope user
claude plugin update turn-compass@claude-code-mods --scope user
claude plugin update prompt-studio@claude-code-mods --scope user
```

**卸载**：只执行要移除的插件对应的那一行。

```sh
claude plugin uninstall resume-lens@claude-code-mods --scope user
claude plugin uninstall prompt-timeline@claude-code-mods --scope user
claude plugin uninstall status-band@claude-code-mods --scope user
claude plugin uninstall turn-compass@claude-code-mods --scope user
claude plugin uninstall prompt-studio@claude-code-mods --scope user
```

确定不再使用本市场的任何插件后，才需要移除市场：

```sh
claude plugin marketplace remove claude-code-mods
```

## 常见问题

**安装了但没有看到插件，怎么确认？**

在系统终端检查插件来源、版本、安装范围和启用状态：

```sh
claude plugin list --json
```

确认插件名以 `@claude-code-mods` 结尾，安装范围为 `user` 且已启用。重新打开交互式终端会话，再按对应插件的说明操作。

**刷新了市场，为什么还是旧功能？**

刷新市场只更新可安装的目录。还需执行对应插件的更新命令，重启后检查安装版本。不要同时加载同名开发副本。

**为什么会话回览搜不到刚才的提问？**

当前对话不在历史列表里，请用[提问时间线](#提问时间线)定位。如果在找更早的会话，先确认项目目录，再按 **m** 加载下一批记录。按 **g** 可刷新当前搜索。

**预览会把会话发送给模型吗？**

Resume Lens 只在本地读取历史记录，不发起模型请求，也不保存搜索索引。凭据遮蔽不能保证隐藏所有个人信息，共享屏幕前请检查可见内容。

## 参与开发

在独立 worktree 中把 `example-mod` 换成自己的插件名。脚手架只创建新插件目录，不改市场、不安装插件；未登记前可以单独跑校验和测试。

```sh
python3 -I scripts/mods.py new example-mod
python3 -I scripts/mods.py check example-mod
```

集成人登记插件并更新双语首页后，用上一份可安装版本作为基准做静态检查，示例假设该基准为 `origin/main`：

```sh
python3 -I scripts/mods.py check --static --base origin/main
```

完整流程见[开发指南](CONTRIBUTING.md)、[架构约定](docs/architecture.md)和[组合验收矩阵](docs/testing-matrix.md)。

## 参考资料

- [插件市场清单](.claude-plugin/marketplace.json)：核对插件名称和来源。
- [上游来源与设计致谢](README.md#upstream--acknowledgments)：区分直接引入的源码与设计参考。
- [Image Preview 许可证](plugins/prompt-studio/LICENSE)：本仓库保留上游许可和署名。
