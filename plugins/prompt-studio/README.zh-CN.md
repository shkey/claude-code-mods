# Prompt Studio · 输入增强

[English](README.md) · [图片显示与平台要求](IMAGES.md) · [预发布试用者迁移](native/README.md) · [开发与验收](DEVELOPMENT.md)

在 Claude Code 终端里全选草稿、编辑多行文字和预览附件。基础功能不依赖特定终端，不读取系统剪贴板，不调用模型。`0.3.3` 在 Claude Code `2.1.358` 上通过终端测试。鼠标操作和附件栏需使用全屏终端布局。

```text
/plugin install prompt-studio --marketplace shkey/claude-code-mods
```

## 更新 Prompt Studio

从 `0.3.3` 起，Studio 不再调整输入框上方各行的顺序。请按附件标签找预览入口，它不一定紧挨状态栏。与 Turn Compass 搭配时，先复制需要保留的面板修改、关闭面板，再在空草稿上选择建议。

`0.3.2` 修复了跨会话全选、切换项目后误用旧图片、长目录找图和附件翻页后的悬停残留。原稿变化时，面板会提示当前编辑的是本地副本。先复制要保留的修改，再点 **Refresh** 载入原稿。

按原安装作用域更新。以下为用户级示例，项目级请在项目内把 `user` 改为 `project`。核对安装版本（新行序行为需要 `0.3.3` 或更高版本），再新开不带 `--plugin-dir` 的会话。

```sh
claude plugin marketplace update claude-code-mods
claude plugin update prompt-studio@claude-code-mods --scope user
claude plugin list --json
```

## 从 Image Preview 迁移

本市场用 Prompt Studio 替代 Image Preview 0.2.6。先记下原作用域、启用状态和 `window` 值。**市场刷新可能只迁移配置，没有安装新版**。更新后再次核对新 ID、版本与安装路径。

```sh
claude plugin marketplace update claude-code-mods
claude plugin list --json
```

只有旧版原本启用、新版却没有安装时，才在原作用域显式安装。以下是用户级示例，项目级改用 project。安装会启用插件；原本禁用时，建议先不安装。

```sh
# 旧版关闭过浮窗时保留该偏好，否则省略 --config window=false。
claude plugin install prompt-studio@claude-code-mods --scope user --config window=false
claude plugin list --json
```

项目级安装把 `user` 改为 `project`。确认新版版本、安装路径及浮窗偏好。如果 `image-preview@claude-code-mods` 仍安装且启用，先在原作用域停用这个旧 ID，保留安装以便回退。在不带开发目录参数的新会话中，确认只显示一行附件、图片能实际预览。Better Claude 的副本不属于本市场，不会自动迁移；不要同时启用两套图片预览，也不要清理缓存来强制升级。

## 日常操作

- **F6** 或 **Ctrl+X 后按 S**：全选当前草稿。用文字替换或按 Backspace 删除，Esc 取消。若光标在另一端导致删除键没有动作，按提示改用相反方向的删除键。用 **Ctrl+_** 或 **Ctrl+-** 走原生撤销。
- **Ctrl+X 后按 E 或 I**：打开本地多行编辑缓冲或附件列表。已有文字时，先点击编辑区。Ctrl+J 换行；Find 和 With 做字面量全部替换。**Enter / Copy edits** 只复制，不回填或发送；关闭前先复制需要保留的编辑。
- **Ctrl+G**：在原生外部编辑器中查看和修改已折叠的完整原文；原样退出可能仍显示折叠块。

可用下方命令打开面板。把修改复制出来后，关掉面板、确认当前草稿，再自行粘贴。要直接编辑并保存，关掉面板后用宿主的 Ctrl+G；这不依赖面板回填。

```text
/studio
```

### 悬停速览与点击预览

图片可悬停速览，移开收起；没有可用浮窗和对话行时，可在输入框上方看到终端小图。只有宿主在同一次编辑事务中交给插件原文时，文本标签才显示最多 3 行速览，点击后可读全文、用 **Copy** 复制当前块。宿主若只提供折叠标签，悬停仅显示提示；点击可定位该块，但不会显示或复制原文。要查看或修改整稿，先关闭面板，再按 **Ctrl+G** 打开自己配置的外部编辑器。

**‹ / › 按草稿顺序浏览附件**，例如 Text #3（3/4）之后是 Image #4（4/4）。**All** 返回附件列表，**Esc** 关闭；**View** 直接打开列表。混合草稿中点击图片标签在面板预览，**Open** 在桌面查看器中打开已解码的 PNG 副本；纯图片草稿单击打开桌面查看器；SSH 或没有支持的查看器时，单击改为打开终端面板。原生粘贴改变附件列表后，点 **Refresh** 查看新草稿。如果编辑区还有未复制的修改，请先点 **Copy edits**，复制成功后即可切换至新附件。PDF、File、Document 只显示编号引用，不读取文件内容。

桌面查看仅适用于当前会话中成功解码的图片，SSH 下不可用；打开的是缩放后的预览，不是原附件。

正式版不使用终端代理、自动导出或随附的编辑器。试用过这些功能的用户请看[恢复普通启动方式](native/README.md)。

大段粘贴及粘贴图片可能直接绕过编辑事件。**要替换整份草稿，请先全选并按 Backspace，再粘贴**。插件不擅自二次改写。含原生附件时面板只查看，不把标签当原文保存。文本编辑限制为 131,072 个 UTF-16 代码单元。面板可见但未聚焦时会拦截原框的普通编辑及单次回车，不保证系统组合键或批量输入；操作原输入框前请关闭面板。

## 配置

```text
/plugin configure prompt-studio@claude-code-mods
```

图片预览 `imagePreview`、文本块 `textPreview`、图片浮窗 `window` 和快捷键 `shortcuts` 默认开启。仅想保留图片预览时关闭 `shortcuts` 和 `textPreview`。`toolbar` 默认关闭，打开后纯文本草稿也显示操作栏。`ctrlA` 默认关闭，开启后接管实际送达的 Ctrl+A，替代行首动作。

**⌘A**：插件收不到宿主已经拦截的 Command 组合键。可以在只用于 Claude Code 的终端配置中把 ⌘A 映射为 F6，将终端全选绑定到其他按键。若宿主不支持按程序区分，优先直接用 F6，避免影响 Shell 和 Neovim。不会自动修改任何宿主设置。

## 常见问题

- **点击文本只显示折叠提示**：Claude Code 没有把原文交给插件。关闭面板后按 Ctrl+G；重新粘贴也不保证能在面板内看到正文。
- **Ctrl+G 显示编辑器已停用**：恢复之前的 `VISUAL` / `EDITOR`，然后新开会话。旧预发布启动方式不再支持。
- **图片没有桌面浮窗**：`window` 只控制图片浮窗。SSH 不会在远端打开查看器；可点击图片标签或 **View** 到面板查看。

## 参考资料

- [开发与验收](DEVELOPMENT.md)：开发启动、实现分工、回归命令及迁移验收。
- [图片显示](IMAGES.md) · [预发布试用者迁移](native/README.md) · [上游来源与许可证](THIRD_PARTY_NOTICES.md)。
