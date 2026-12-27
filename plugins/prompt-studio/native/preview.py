#!/usr/bin/env python3
"""旧预览启动器的停用入口。直接启动 Claude Code，不代理终端。"""
import sys


if __name__ == '__main__':
    print('Prompt Studio: preview launcher disabled. Start Claude Code directly; use Ctrl+G for your external editor.', file=sys.stderr)
    sys.exit(69)
