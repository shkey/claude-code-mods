# Prompt Studio 开发与验收

适用对象：维护者、贡献者及协作 AI Agent。本文以 `0.3.3` 源码和 Claude Code `2.1.358` 为基线；可安装版本以市场与安装记录为准。使用方法见[中文指南](README.zh-CN.md)和[英文指南](README.md)，通用发布规则见[仓库 AGENTS.md](../../AGENTS.md)。

## 开发入口

在本任务的独立 worktree 根目录运行。开发会话只加载 Prompt Studio 的目录副本；旧 Image Preview 和市场版 Prompt Studio 仅在该进程中停用。先记录实际测试的 CLI 版本，不把该版本当作最低支持版本。

```sh
claude --version
settings='{"tui":"fullscreen","enabledPlugins":{"prompt-studio@claude-code-mods":false,"image-preview@claude-code-mods":false,"image-preview@better-claude":false}}'
claude --plugin-dir ./plugins/prompt-studio --settings "$settings"
```

用上一步由本机引擎生成的 `.claude-plugin/types/` 核对 API。不要手改或提交生成文件。若独立终端报告缺少 `pexpect`，先用 `python3 -I -c "import sys, pexpect; print(sys.executable, pexpect.__version__)"` 核对解释器，再使用已装依赖的 Python 绝对路径。首次出现仓库信任提示时，由操作者自行决定；自动化测试不能代点。

## 修改前先找对应实现

| 入口 | 职责与约束 |
| --- | --- |
| `hooks/register.tsx`、`hooks/studio.tsx` | 生命周期、选区、预览及编辑事务。面板的放置、可见、焦点分别验证；可见不代表输入已经进入编辑区。 |
| `hooks/draft.ts` | 标签解析、UTF-16 范围。只在同一次编辑事务能唯一关联原文时保留它，不用标签推测正文。 |
| `hooks/chip.tsx`、`hooks/hover.tsx` | 图片指针事件和混合附件悬停感应。不要把原生 Button 改成只发 UI 消息的点击区：窄窗可能不把它视为主动打开面板。 |
| `hooks/images.tsx`、`hooks/pixels.ts`、`hooks/window.ts` | 按当前项目和会话解析附件路径，解码成限尺寸像素；桌面和图片协议只使用验证后的 PNG 副本。切换会话立即使旧缓存和异步任务失效；SSH 不开远端桌面窗口。 |
| `native/preview.py`、`native/prompt-studio-editor` | 旧入口仅打印停用说明并返回非零，不接管 TTY、不打开文件或建立 IPC。 |

不要把完整草稿、粘贴原文或真实会话信息写入日志、持久状态和测试夹具。不要读剪贴板来猜测旧块的来源，不要把预览转成模型提交。草稿变化、文本分块歧义或回填失败时，不替用户覆盖草稿。没有原文就明确指引手动 Ctrl+G。不要恢复 PTY 注键、读取宿主编辑临时文件或通过环境变量开启旁路。只有宿主提供与用户操作绑定的原文和编辑接口时，才重新评估单块编辑。

## 验收命令

在独立开发会话退出后，从 worktree 根目录运行。终端脚本需本机已有 `pexpect`，用独立临时配置、合成工作区和本地不可达的模型地址测试，不发送真实模型请求。无界面测试通过不代表系统窗口获得真实键盘焦点。

```sh
claude plugin validate .
claude plugin validate plugins/prompt-studio
claude plugin test plugins/prompt-studio
(cd plugins/prompt-studio && test -f .claude-plugin/types/tsconfig.json && bun x --bun -p typescript tsc --noEmit -p .)
python3 -I scripts/check-studio-boundaries.py
sh -n plugins/prompt-studio/native/prompt-studio-editor
python3 -I scripts/check-studio-tty.py
python3 -I scripts/check-studio-preview.py
python3 -I scripts/check-studio-preview.py --combo
python3 -I scripts/check-studio-preview.py --buffer
python3 -I scripts/check-studio-preview.py --switch-image
python3 -I scripts/check-studio-preview.py --history
python3 -I scripts/check-studio-preview.py --long-path
git diff --check HEAD
```

默认 PTY 回归覆盖宽窄窗的图文悬停、混合导航及读回；可用 `--hover`、`--mixed`、`--photo` 或 `--triple` 单跑。`--buffer` 另测编辑缓冲、失焦回车及原生撤销。`--switch-image` 用真实 `/clear` 和两张不同颜色的图片核对色块前景、背景及会话目录，分别记录两次编号。`--long-path` 覆盖宿主缩短的项目目录。引擎测试另覆盖同号复用、晚到解码、跨项目切换、失效的 F6 请求、过期面板操作与拒绝打开。`--history` 分别用 CLI 启动参数 `--resume` 和会话内命令 `/resume` 打开临时合成存档，检查历史首行及图片列表的悬停像素。夹具须保留终端输入来源标记，缺失时宿主会标为 `unclassified`，插件不应加载图片。测试预置了当前会话的图片文件，不验证过期图片的恢复。停用入口回归与宿主外部编辑器回归分开：前者检查不会修改文件或接管终端，后者用只读合成编辑命令验证宿主交付的整稿字节，均不等于实测用户配置的编辑器。

**人工终端补测**：用两段合成文本夹一张 PNG，分别测宽窗停靠和窄窗内联。验收图文悬停及移出、混合导航、图片实际像素；无正文时应显示折叠提示，不能声称已有速览。关面板后按 Ctrl+G 确认可用个人编辑器；保存、取消、焦点以及输入法行为按实际编辑器分别记录。

## 迁移与发版核对

引擎没有按草稿版本原子回填的参数；先 `prompt.read` 再 `prompt.fill` 会覆盖两步之间绕过编辑钩子的原生粘贴。Prompt Studio 不调用 `prompt.fill`：面板只维护本地缓冲，用户明确复制后自行粘贴；全选替换由当前原生 `prompt.edit` 事务处理，直接编辑仍走宿主的外部编辑器。不要为面板保存、撤销重做或边界删除重新引入整稿回填。测试须覆盖交接时新增原生附件，不能只测先改草稿再按按钮。

运行文件变化时按[仓库发布规则](../../AGENTS.md#3-版本检查与发布)核对上一可安装版本。市场 `renames` 不等同于安装迁移：显式安装验收须覆盖用户级、项目级、旧版原本启用和原本禁用。禁用用户默认不安装，不临时改变启用状态。macOS 可用隔离脚本复核候选分发文件：

```sh
python3 -I scripts/check-studio-migration.py --mode manual --new-plugin plugins/prompt-studio
```

若要复查自动重命名，单独用 `--mode auto` 输出结果；不要把手动路径通过报告成自动迁移通过。推送后还需从正式市场刷新，核对 ID、作用域、版本、`installPath` 和运行文件，再用**没有开发目录覆盖**的新会话验收。隔离的本地市场测试不能代替这一步。提交、推送、安装、真人验收分别记录，不因文档补齐而宣称发布完成。

## 常见问题

- **图片能显示，文字只有提示**：先检查全屏和鼠标事件；如果宿主未交付原文，只有折叠提示是预期行为。
- **Ctrl+G 仍指向旧编辑器**：恢复正常 `VISUAL` / `EDITOR` 并新开会话，不应让插件代替用户调起编辑器。
- **插件更新后行为不变**：核对当前启动参数、市场来源及实际安装文件。不要删除缓存，也不要读用户真会话来构造测试。

## 参考资料

- [仓库开发与发布约定](../../AGENTS.md)
- [图片显示与平台边界](IMAGES.md) · [预发布试用者迁移](native/README.md) · [上游来源与许可证](THIRD_PARTY_NOTICES.md)
