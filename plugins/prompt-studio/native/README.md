# 从预发布辅助程序迁移 / Preview helper migration

预发布版本的 PTY 启动器和随附的 macOS 编辑器已停用。新版的同名入口只提示停用，不启动 Claude Code、不接管终端、不读取草稿文件。仍运行旧辅助程序的会话不会自动切换：先保全未发送的草稿，再结束会话并正常启动。无需删除插件缓存。

如果旧试用命令只给那一次启动设置了 `VISUAL` / `EDITOR`，在新终端用原来的方式启动即可。如果曾在 shell 配置中把它们指向 `prompt-studio-editor`，请恢复原编辑器，再新开 Claude Code 会话。关闭 Studio 面板后手动按 **Ctrl+G**，宿主会在该编辑器中打开整稿，不再支持自动导出或单块编辑。

The prerelease PTY launcher and bundled macOS editor are disabled. The old command paths now report that they are disabled and exit without starting Claude Code, taking over the terminal or reading a draft. Keep any unsent draft you need before ending a session that still uses the old helpers, then launch Claude Code normally. Do not delete plugin caches.

If the old command set `VISUAL` / `EDITOR` only for that launch, start a new session as usual. If your shell configuration points either variable at `prompt-studio-editor`, restore your previous editor before restarting. Close the Studio panel and press **Ctrl+G** to view or edit the full draft in that editor. Automatic export and single-block editing are not supported.

[中文指南](../README.zh-CN.md) · [English guide](../README.md)
