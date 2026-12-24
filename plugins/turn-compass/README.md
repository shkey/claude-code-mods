# Turn Compass · 回顾与下一步

在 Claude Code 终端的输入框上方回顾本轮进展，预览下一步建议。点击候选只填入草稿，不会替你发送。**默认关闭生成**，不改主模型或原生续写设置。开发版交互验证使用 Claude Code 2.1.358。

## 安装

在 Claude Code 输入框中安装：

```text
/plugin install turn-compass --marketplace shkey/claude-code-mods
```

也可以在系统终端安装。首次使用这个市场时添加一次：

```sh
claude plugin marketplace add shkey/claude-code-mods --scope user
```

已添加过市场的用户不必重复添加，先刷新目录：

```sh
claude plugin marketplace update claude-code-mods
```

只安装 Turn Compass：

```sh
claude plugin install turn-compass@claude-code-mods --scope user
```

重新启动 Claude Code，不要同时用 `--plugin-dir` 加载同名开发副本。安装后没有自动出现卡片是正常的。

## 先用示例试手感

输入以下命令查看固定示例（最多三项，不请求模型）：

```text
/compass demo
/compass demo long
```

第二条演示含三行中文、超过 160 字符的英文长句和多行回顾。收起时用 ↵ 标记换行，预览仍限定一行。展开后长候选逐条翻页，短候选并排收起、展开比较。点击续行也会填入完整提示词，保留原有换行（CRLF 转 LF），不把屏幕自动折行写进草稿。极长文本可能需要在状态栏区域滚动。回顾和单条候选分别限制为 320、512 个 UTF-16 单元；超长、含隐藏控制字符或候选任一行以命令前缀开头时拒绝该项，不静默截短后填入。

- 常态两行。紫色标题、浅蓝回顾采用主题色。全屏终端的鼠标悬停会临时借用回顾行预览当前候选，移开恢复，不操作输入框。
- 预览放不下或终端不支持悬停时，点击「回顾 +」或「示例 +」展开本页原文。点击「−」收回，点击页码循环翻页，点击 × 关闭。窄小窗口内优先把卡片排到状态栏前，不强制滚动。
- 点击候选只填入可编辑的草稿，不自动发送；已有文字时保留原稿。无候选快捷键。请核对提示词后再发送，建议不是操作授权。

## 模式与额度

**建议先用按需模式**。执行后正常提问，下一轮成功回复后点击「生成回顾与下一步」才会调用模型。真实生成会向所选模型发送对话摘录，可能产生费用。

```text
/compass manual
```

需要每轮自动生成时，改用自动模式：

```text
/compass on
```

停止生成并清除当前回顾：

```text
/compass off
```

默认请求独立的 `claude-haiku-5-5`，不改变主对话。`model haiku` 恢复该默认值；也可以指定网关支持的模型 ID。只有显式配置 `session` 才跟随主模型（旧版若保存过该值，请在插件配置里改掉）。模型不可用时提示失败，不在插件内自动回退。实际路由和计费以网关为准。

`language` 默认为 `auto`：同一次生成中根据用户本轮问题和此前至多两条用户用语样本（每条最多 32 个码点）判断主要语言，短答沿用此前语言，忽略代码、日志和引用。样本只保存在当前实例内，切换会话时清空。可用 `lang` 指定语言标签，固定语言不附送样本。只影响回顾和候选，界面和离线示例不翻译。以下命令按需分别执行：

```text
/compass limit 5
/compass count 3
/compass model haiku
/compass lang auto
/compass lang zh-CN
/compass stats
/compass
/compass hide
```

## 保存默认值与查看用量

上述命令只改当前插件实例。要让新会话沿用设置，在 Claude Code 中打开插件配置：

```text
/plugin configure turn-compass@claude-code-mods
```

| 配置项 | 默认值 | 作用 |
| --- | --- | --- |
| `enabled` | `false` | 开启后，新会话自动生成。按需模式通过命令临时开启。 |
| `model` | `claude-haiku-5-5` | 独立回顾模型，不切换主对话模型。 |
| `language` | `auto` | 自动判断或填写语言标签。 |
| `count` | `3` | 最多生成 1–9 条候选，实际可少于上限。 |
| `requestLimit` | `20` | 每次加载最多调用 1–999 次，不是金额上限。 |

- 每次加载重新计数，多终端分别计数。按需和自动共用上限；开关、换模型不清零。到限停止，不自动重试或换模型。提高上限后从下一轮继续。
- 统计覆盖 Compass 调用，不包括主对话、原生建议和其他插件。按发起调用的次数计上限，已发出的失败或取消请求也占一次。只累计引擎返回的输入、输出、缓存读写 token。耗时从调用前到拿到返回，不含自动等待与绘制。没有返回的调用可能产生费用；次数不是金额上限，实际以服务商账单为准。
- 自动等待 150 ms，已有文字草稿则不请求。略过常见纯寒暄、子代理、非交互模式、空提问、中断、拒答、错误及空回复。新一轮开始时取消旧任务。每个符合条件的轮次最多调用一次 `$.model.complete`，超时 12 秒，低 effort，输出上限 `160 + 80 × 候选数`。模型只写一份完整请求，按钮、预览和草稿均取自原文。
- 发送上次回顾、本轮问题、最终回答的首尾摘录，分别最多保留 96、480、1440 个 UTF-16 单元（另有省略标记）。不读取单独的工具结果、附件或会话日志。摘录仍可能含敏感信息或遗漏中间约束，开启前确认模型数据处理范围。切换会话或重载不从历史补算。

交互参考 [next-steps](https://github.com/anthropics/claude-plugins-community/tree/main/next-steps)，独立实现。建议不要同时开启两套候选。

## 更新与卸载

更新安装版后重启 Claude Code：

```sh
claude plugin marketplace update claude-code-mods
claude plugin update turn-compass@claude-code-mods --scope user
claude plugin list --json
```

找不到命令时，检查安装列表中 `turn-compass@claude-code-mods` 的版本、作用域和启用状态。示例正常但真实生成失败时，先检查所选模型是否可用、调用次数是否已到上限。示例不验证模型连通性。

只卸载本插件：

```sh
claude plugin uninstall turn-compass@claude-code-mods --scope user
```

## 开发验证

仅开发者需要从仓库根目录加载源码，不要同时启用同名安装版：

```sh
claude --plugin-dir ./plugins/turn-compass
```

开发会话退出后，从仓库根目录检查：

```sh
claude plugin validate .
claude plugin validate plugins/turn-compass
claude plugin test plugins/turn-compass
(cd plugins/turn-compass && bun x --bun -p typescript tsc -p .)
git diff --check
```
