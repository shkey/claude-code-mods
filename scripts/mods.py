#!/usr/bin/env python3
"""从独立 worktree 创建和检查 mod。不改市场、不暂存、不发布。"""

import argparse
import json
import re
import shlex
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MARKET = ROOT / '.claude-plugin/marketplace.json'
MANIFEST = '.claude-plugin/plugin.json'


def scaffold(name: str) -> None:
    market = json.loads(MARKET.read_text(encoding='utf-8'))
    if name in market.get('renames', {}):
        raise ValueError('名称已用于旧插件迁移，请另选名称')
    directory = ROOT / 'plugins' / name
    if directory.parent.is_symlink():
        raise ValueError('plugins 目录不能是链接')
    if directory.exists() or directory.is_symlink() or any(p['name'] == name for p in market['plugins']):
        raise ValueError(f'{name} 已存在或已登记，不覆盖')
    description = f'/{name} 显示本地命令说明。'
    manifest = dict(name=name, version='0.1.0', description=description)
    files = {
        MANIFEST: json.dumps(manifest, ensure_ascii=False, indent=2) + '\n',
        'hooks/hooks.json': '{\n  "modules": ["./register.ts"]\n}\n',
        'hooks/register.ts': f"""import type {{ Register }} from 'claude-code'

const name = '{name}'

export const register: Register = on => {{
  on('session.start', async ($, e, next) => {{
    if (e.surface === 'terminal' && e.isInteractive) {{
      await $.command.register({{ name, description: '显示本地命令说明', isTerminalOnly: true }})
    }}
    return next(e)
  }})
  on('command.run', {{ command: name }}, () => ({{ text: '/{name} · 本地命令', isTextDisplayOnly: true }}))
}}
""",
        'tests/register.test.ts': f"""import {{ expect, test }} from 'claude-code/testing'

test('交互终端注册命令，只在本地显示结果', async ($, on) => {{
  const commands: string[] = []
  on('session.start', (_, e) => ({{ cwd: e.cwd }}))
  on('command.register', (_, e) => {{
    commands.push(e.name)
    return {{ value: {{ command: e.name }} }}
  }})
  await $.session.start({{ cwd: '/mock', surface: 'terminal', isInteractive: true }})
  expect(commands).toEqual(['{name}'])
  const result = await $.command.run({{
    command: '{name}', args: '', origin: {{ kind: 'composer' }},
    presentation: {{ isFullscreen: true, columns: 120 }},
  }})
  expect(result.text).toContain('/{name}')
  expect(result.isTextDisplayOnly).toBe(true)
}})
""",
        'README.md': f'# {name}\n\n在交互终端输入 `/{name}` 查看说明。不读取历史、不请求模型、不改写草稿。\n',
    }
    # 目录独占创建。同名任务同时启动时，只有一个能写入。
    directory.mkdir(parents=True, exist_ok=False)
    for relative, content in files.items():
        path = directory / relative
        path.parent.mkdir(exist_ok=True)
        with path.open('x', encoding='utf-8') as stream:
            stream.write(content)
    print(f'已创建 plugins/{name}，未改市场。先替换示例行为和测试，再交给集成人登记：')
    print(json.dumps(dict(name=name, source=f'./plugins/{name}', description=description), ensure_ascii=False))


def display(value: object) -> str:
    text = str(value)
    return text if text.isprintable() else repr(text)


def git(*args: str) -> str:
    return subprocess.check_output(['git', *args], cwd=ROOT).decode('utf-8', 'surrogateescape')


def precedence(version: str) -> tuple:
    core, _, pre = version.split('+', 1)[0].partition('-')
    parts = tuple((0, int(s)) if s.isdigit() else (1, s) for s in pre.split('.'))
    return tuple(map(int, core.split('.'))), not pre, parts


def runtime(path: Path) -> bool:
    # 只豁免约定的文档和测试。skills/ 下的 Markdown、资源、声明等都可能影响运行。
    return not (path.parts[0] in ('tests', 'docs') or
                (len(path.parts) == 1 and path.suffix == '.md') or
                (path.parts[0] == 'native' and path.name == 'README.md') or
                path.name.endswith(('.test.ts', '.test.tsx')))


def review_size(path: Path, tree: str, old_paths: set[str]) -> None:
    if path.suffix not in ('.ts', '.tsx') or path.name.endswith('.d.ts'):
        return
    source = ROOT / path
    if not source.is_file() or source.is_symlink():
        return
    lines = len(source.read_bytes().splitlines())
    if lines <= 400:
        return
    key = path.as_posix()
    before = len(git('show', f'{tree}:{key}').splitlines()) if key in old_paths else 0
    if lines > before:
        print(f'复核：{display(key)} 从 {before} 增至 {lines} 行。请说明职责或提取独立逻辑，不按行数机械拆分。')


def check_changes(base: str, plugin: str | None) -> None:
    try:
        tree = git('rev-parse', '--verify', '--end-of-options', f'{base}^{{tree}}').strip()
    except subprocess.CalledProcessError as error:
        raise ValueError(f'无法读取本地基准：{base}') from error
    # 禁用重命名折叠，确保跨插件移动的来源和目标都会检查。
    files = git('diff', '--no-renames', '--name-only', '-z', tree, '--')
    files += git('ls-files', '--others', '--exclude-standard', '-z')
    changed = sorted({Path(p) for p in files.split('\0') if p})
    if plugin:
        # 即使工作区又改回原文，index 里也可能还留着越界改动。
        staged = git('diff', '--cached', '--no-renames', '--name-only', '-z', tree, '--')
        touched = set(changed) | {Path(p) for p in staged.split('\0') if p}
        outside = [str(p) for p in sorted(touched) if not p.is_relative_to('plugins', plugin)]
        if outside:
            raise ValueError(f'超出 plugins/{plugin}/ 写入范围：' + ', '.join(outside))
    old_paths = set(git('ls-tree', '-r', '--name-only', '-z', tree, '--', 'plugins').split('\0'))
    affected: dict[str, list[Path]] = {}
    for path in changed:
        if len(path.parts) >= 3 and path.parts[0] == 'plugins':
            relative = Path(*path.parts[2:])
            affected.setdefault(path.parts[1], []).append(relative)
            if runtime(relative):
                review_size(path, tree, old_paths)
    errors = []
    for name, paths in affected.items():
        manifest = f'plugins/{name}/{MANIFEST}'
        if not (ROOT / manifest).is_file():
            errors.append(f'{name} 缺少当前 manifest；移除或改名需单独核对迁移')
            continue
        version = json.loads((ROOT / manifest).read_text(encoding='utf-8'))['version']
        if manifest not in old_paths:
            print(f'{display(name)}：新增 → {display(version)}')
            continue
        previous = json.loads(git('show', f'{tree}:{manifest}'))['version']
        payload = [str(p) for p in paths if runtime(p)]
        print(f'{display(name)}：{display(previous)} → {display(version)}，运行文件变更 {len(payload)} 个')
        if payload and precedence(version) <= precedence(previous):
            errors.append(f'{name} 需要升版（高于 {previous}）：' + ', '.join(payload))
    if errors:
        raise ValueError('\n'.join(errors))
    # Git 会回显有空白问题的源行，也要按不可信文本处理。
    try:
        git('diff', '--check', tree, '--')
    except subprocess.CalledProcessError as error:
        raise ValueError('Git 空白检查失败：' + error.output.decode('utf-8', 'replace').strip()) from error


def check(args: argparse.Namespace) -> None:
    name = args.name
    selection = ['--plugin', name] if name else []
    subprocess.run([sys.executable, '-I', 'scripts/check-mod-manifests.py', *selection], cwd=ROOT, check=True)
    if args.base is not None:
        check_changes(args.base, name)
    if args.static:
        return
    targets = [name] if name else [entry['name'] for entry in json.loads(MARKET.read_text(encoding='utf-8'))['plugins']]
    if args.types:
        missing = [target for target in targets if not all(
            (ROOT / 'plugins' / target / path).is_file()
            for path in ('tsconfig.json', '.claude-plugin/types/tsconfig.json')
        )]
        if missing:
            flags = [arg for target in missing for arg in ('--plugin-dir', f'./plugins/{target}')]
            command = shlex.join(['claude', *flags])
            raise ValueError(f'缺少本机声明，请先排除同名安装版，在独立终端运行 {command}')
    subprocess.run(['claude', '--version'], cwd=ROOT, check=True)
    if not name:
        subprocess.run(['claude', 'plugin', 'validate', '.'], cwd=ROOT, check=True)
    for target in targets:
        directory = ROOT / 'plugins' / target
        for action in ('validate', 'test'):
            subprocess.run(['claude', 'plugin', action, str(directory)], cwd=ROOT, check=True)
        if args.types:
            subprocess.run(['bun', 'x', '--bun', '-p', 'typescript', 'tsc', '--noEmit', '-p', '.'], cwd=directory, check=True)
    if not args.types:
        print('未执行类型检查；生成声明后加 --types。')


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='action', required=True)
    commands.add_parser('new', help='仅在 plugins/ 下新建目录').add_argument('name')
    verify = commands.add_parser('check', help='检查单插件或整个市场')
    verify.add_argument('name', nargs='?', help='单插件模式无需市场登记')
    verify.add_argument('--base', help='对照本地 Git 基准检查升版，指定插件时同时检查写入范围')
    mode = verify.add_mutually_exclusive_group()
    mode.add_argument('--static', action='store_true', help='仅检查文件，不运行引擎')
    mode.add_argument('--types', action='store_true', help='同时执行无产物类型检查')
    args = parser.parse_args()
    if args.name is not None and not re.fullmatch(r'[a-z][a-z0-9]*(?:-[a-z0-9]+)*', args.name):
        parser.error('名称须以小写字母开头，只含小写字母、数字和分隔用的短横线')
    try:
        if args.action == 'new' and args.name is not None:
            scaffold(args.name)
        else:
            check(args)
    except (ValueError, OSError, KeyError, subprocess.CalledProcessError) as error:
        print(f'检查或创建失败：{display(error)}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
