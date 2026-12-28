# 组合验收矩阵

本矩阵用于验证多个 Claude Code mod 共存时的生命周期、布局、草稿保护和历史状态。单插件测试不能替代组合验收；真实终端验收也不能用 engine mock 结果代替。

## 1. 基础检查

从仓库根目录执行。全仓入口按市场清单发现插件，无需在此手工追加插件名。基准选择、单插件模式和生成声明的步骤见[开发指南](../CONTRIBUTING.md)。

```sh
python3 -I scripts/test_mods.py
python3 -I scripts/mods.py check --base origin/main --types
```

按变更插件运行测试和类型检查。类型声明由加载开发目录的本机引擎生成；缺少声明时先完成开发启动，不要让编译器写出 JavaScript。不要把生成的 `.claude-plugin/types/`、真实会话、用户配置或凭据提交到仓库。

改动输入区布局时，加跑三个插件的终端回归（需要 `pexpect` 和可用的图像转换工具）：

```sh
python3 -I scripts/check-studio-preview.py --combo
```

脚本在隔离配置下启动真实 CLI，分别用 164 和 86 列、相反的目录加载顺序，检查 Status Band、Compass 离线示例，再粘贴合成图片，按实际可悬停位置点击并核对红色像素。它不检查真实模型、桌面浮窗或另外两个插件。单插件和恢复会话的命令见 [Studio 开发指南](../plugins/prompt-studio/DEVELOPMENT.md#验收命令)。

## 2. 推荐组合

| 组合 | 目标 | 必测布局 |
| --- | --- | --- |
| `prompt-studio` | 本地草稿、文本和图片附件 | 空草稿、混合草稿、图片缺失、复制不回填 |
| `prompt-studio + turn-compass` | 草稿编辑与可选 AI 建议 | demo 不调用模型、已有草稿不覆盖、面板打开时不误填 |
| `status-band + prompt-timeline` | 当前会话观测与导航 | 状态带更新、时间线跳转、Git history 重新可见 |
| `resume-lens + prompt-studio` | 恢复历史会话后重新绑定输入附件 | `/resume-lens` 恢复、旧图片失效、新草稿可读 |
| 五个插件 | 完整开发者组合 | 行顺序、pane 切换、恢复、压缩、失败路径 |

## 3. 场景矩阵

下表是验收要求，不是通过记录。✓ 表示需要核验该插件，— 表示该场景不要求检查这一项。

| 场景 | `prompt-studio` | `turn-compass` | `status-band` | `prompt-timeline` | `resume-lens` | 证据 |
| --- | --- | --- | --- | --- | --- | --- |
| 新建空会话 | ✓ | demo | ✓ | ✓ | — | 真实终端截图或录屏 |
| 已有普通草稿 | ✓ | 候选保持原稿 | — | — | — | 草稿字节未被覆盖 |
| 图文混合草稿 | ✓ | 候选不替换附件 | — | — | — | Text/Image 按草稿顺序 |
| Prompt Studio 编辑 pane 打开 | ✓ | 不覆盖本地副本 | — | — | — | 回车、复制、关闭均可控 |
| `/clear` | 缓存失效并重绑 | 取消旧请求 | 状态重建 | transcript 重置 | — | 新 session ID 或新状态 |
| `/resume` 或 `session.load` | 旧任务失效 | 清理上一轮回顾 | 恢复 usage/title | 重新读取 transcript | 恢复结果可见 | 无旧数据污染 |
| 历史中重复图片编号 | 只加载当前 session | — | — | — | — | 不显示错误图片 |
| 晚到异步结果 | 不得覆盖新 session | 不得显示旧卡片 | 不得写入新状态 | 不得恢复旧索引 | 不得改当前选择 | 日志/界面均无污染 |
| transcript 压缩后 | 不猜测原文 | 摘录保持边界 | compact 后 context 重置 | 跳转失败有提示 | 预览不假设完整 | 明确显示不可用原因 |
| 宽窗 fullscreen | hover、dock、图片像素 | hover、候选分页 | 多行状态带 | 右侧 pane | 双栏 pane | 人工点击结果 |
| 窄窗 | 内联/降级预览 | 不强制滚动 | 状态带不吞输入 | 不显示或手动打开 | 列表/详情切换 | 人工键盘和滚轮 |
| SSH | 不开桌面窗口 | 不额外请求 | 正常降级 | 按宿主能力 | 本地文件读取边界 | 无远端桌面副作用 |
| 模型生成关闭 | 本地功能正常 | 无模型请求 | 正常 | 正常 | 正常 | 请求计数为零 |
| 模型生成开启 | 不读预览内容发模型 | 额度和失败可见 | 正常 | 正常 | 正常 | 真实请求和账单分开记录 |
| 插件禁用一个 | 其他 row/pane 正常 | 不依赖缺失插件 | 不依赖缺失插件 | 不依赖缺失插件 | 不依赖缺失插件 | 无 `plugin not found` 级联失败 |

## 4. AbovePrompt 验收规则

组合验收时记录以下事实：

1. 每个插件只产生自己的 row。
2. 禁用 `status-band` 后，`prompt-studio` 仍能显示自己的 band。
3. 禁用 `prompt-studio` 后，`turn-compass` 仍能显示自己的回顾。
4. 插件不会按另一个插件的 ID 删除或移动 row。
5. 窄窗和 survey 状态下，不因为布局调整而强制滚动用户视口。
6. 行顺序以实际宿主渲染结果为准，不把某个插件的相对位置写成 API 保证。

## 5. Pane 验收规则

每个 pane 都要单独记录：

- 首次打开是否 placed；
- 已在后台 tab 时能否重新置顶；
- 关闭后是否取消 timer、扫描和异步读；
- session 切换后是否清理旧选择；
- 宽窗和窄窗的滚动区域是否正确；
- 失败时是否留在 pane 内并给出可行动提示；
- 关闭 pane 是否改变草稿或会话状态。

## 6. 模型与隐私证据

`turn-compass` 的验收必须分开记录：

- 离线 `/compass demo`；
- 模拟 `model.complete` 返回；
- 真实模型返回；
- 引擎报告的 input/output/cache token；
- 服务商实际账单。

请求次数不是金额上限。失败、取消或没有返回 usage 的请求不能按零费用处理。Prompt Studio 的本地预览和 Resume Lens 的本地扫描不应被描述为模型请求。

## 7. 发布前记录模板

```text
变更插件：
上一可安装版本：
本次版本：
工作树：
Claude Code 实测版本：

通过：
- manifest/source 校验
- plugin validate
- plugin test
- 类型检查
- 组合验收
- 新会话验收
- 恢复会话验收

跳过：
- 项目：
- 原因：
- 风险范围：

未验证范围：
- 项目：
```
