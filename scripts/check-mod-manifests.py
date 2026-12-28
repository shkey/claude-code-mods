#!/usr/bin/env python3
"""检查本地分发目录，不加载插件代码。"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
MARKETPLACE = ROOT / ".claude-plugin" / "marketplace.json"
PLUGIN_ID = re.compile(r'[a-z][a-z0-9]*(?:-[a-z0-9]+)*')
NUMBER = r"(?:0|[1-9][0-9]*)"
PRE = rf"(?:{NUMBER}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)"
SEMVER = re.compile(
    rf"{NUMBER}\.{NUMBER}\.{NUMBER}(?:-{PRE}(?:\.{PRE})*)?"
    r"(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?"
)


def load_json(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(f"无法读取 JSON：{path.relative_to(ROOT)} · {error}") from error
    if not isinstance(value, dict):
        raise ValueError(f"JSON 根值必须是对象：{path.relative_to(ROOT)}")
    return value


def load_manifest(path: Path, missing_message: str, errors: list[str]) -> dict[str, Any] | None:
    if not path.is_file() or path.resolve() != path:
        errors.append(f"{missing_message}或路径是链接：{path.relative_to(ROOT)}")
        return None
    try:
        return load_json(path)
    except ValueError as error:
        errors.append(str(error))
        return None


def check_plugin(directory: Path) -> list[str]:
    name = directory.name
    errors: list[str] = []
    if directory.resolve() != directory or not directory.is_dir():
        return [f"插件目录不存在或为链接：{name}"]
    if not (directory / 'README.md').is_file():
        errors.append(f"{name} 缺少 README.md")
    sources = [
        path for folder in ('hooks', 'tests') for path in (directory / folder).rglob('*.ts*')
        if path.suffix in ('.ts', '.tsx') and path.is_file()
    ]
    if not any(p.stem.endswith('.test') for p in sources):
        errors.append(f"{name} 缺少 hooks/ 或 tests/ 下的 *.test.ts(x)")
    for path in sources:
        emitted = path.with_suffix('.js')
        if emitted.exists():
            errors.append(f"发现与 TypeScript 同名的产物：{emitted.relative_to(ROOT)}，请检查 tsc --noEmit")

    manifest = load_manifest(directory / '.claude-plugin/plugin.json', '缺少插件 manifest', errors)
    if manifest is not None:
        if manifest.get('name') != name:
            errors.append(f"manifest name 与目录不一致：{name}")
        version = manifest.get('version')
        if not isinstance(version, str) or not SEMVER.fullmatch(version):
            errors.append(f"插件版本不是合法 semver：{name} -> {version!r}")
        if 'types' in manifest and not local_file(directory, manifest['types']):
            errors.append(f"{name} 的 types 必须指向插件内的声明文件")

    hooks = load_manifest(directory / 'hooks/hooks.json', '缺少 hooks manifest', errors)
    if hooks is not None:
        modules = hooks.get('modules')
        if not isinstance(modules, list) or not modules:
            errors.append(f"hooks.json 的 modules 必须是非空数组：{name}")
        else:
            for module in modules:
                # 只允许 hooks/ 下的普通运行文件，不让测试或文档豁免覆盖可执行入口。
                if (not isinstance(module, str) or module.endswith(('.test.ts', '.test.tsx'))
                        or not local_file(directory / 'hooks', module)):
                    errors.append(f"hooks module 必须是插件内 hooks/ 下的非测试文件，不能使用链接：{name} -> {module!r}")
    return errors


def local_file(start: Path, value: object) -> bool:
    if not isinstance(value, str) or not value.startswith('./') or '..' in Path(value).parts:
        return False
    path = start / value
    return path.resolve() == path and path.is_relative_to(start) and path.is_file()


def check(plugin: str | None = None) -> list[str]:
    errors: list[str] = []
    marketplace = load_json(MARKETPLACE)
    entries = marketplace.get("plugins")
    if not isinstance(entries, list):
        return ["marketplace.json 的 plugins 必须是数组"]

    names: set[str] = set()
    directories = {
        path.name for path in (ROOT / "plugins").glob("*")
        if path.is_dir() and not path.name.startswith(".")
    }
    if plugin is not None:
        if not PLUGIN_ID.fullmatch(plugin):
            return [f'插件名称不合法：{plugin!r}']
        if plugin not in directories:
            return [f"插件目录不存在：{plugin}"]
        return check_plugin(ROOT / 'plugins' / plugin)
    if not entries:
        errors.append('marketplace.json 的 plugins 不能为空')
    for entry in entries:
        if not isinstance(entry, dict):
            errors.append("marketplace.json 的插件条目必须是对象")
            continue
        name = entry.get("name")
        source = entry.get("source")
        if not isinstance(name, str) or not PLUGIN_ID.fullmatch(name):
            errors.append(f"插件名称不合法：{name!r}")
            continue
        if name in names:
            errors.append(f"重复的插件 name：{name}")
        names.add(name)
        if 'version' in entry:
            errors.append(f"{name} 只能在插件 manifest 中声明版本")
        if not isinstance(source, str) or name not in directories or source != f"./plugins/{name}":
            errors.append(f"插件 source 必须指向已有的 ./plugins/{name}：{source!r}")
            continue
        errors.extend(check_plugin(ROOT / source))

    for name in sorted(directories - names):
        errors.append(f"插件目录未登记到 marketplace：{name}")

    # 安装示例可以在不同组合里重复；只比对集合，避免手工维护第二份插件列表。
    market_name = marketplace.get('name')
    if not isinstance(market_name, str) or not market_name:
        errors.append('缺少市场 name')
    else:
        install = re.compile(r'^claude plugin install ([^\s@]+)@' + re.escape(market_name) + r'(?=\s|$)', re.M)
        for page in ('README.md', 'README.zh-CN.md'):
            listed = set(install.findall((ROOT / page).read_text(encoding='utf-8')))
            for name in sorted(names - listed):
                errors.append(f'{page} 缺少 {name}@{market_name} 的安装命令')
            for name in sorted(listed - names):
                errors.append(f'{page} 安装命令引用未登记的插件：{name}')

    renames = marketplace.get("renames", {})
    if isinstance(renames, dict):
        for old, new in renames.items():
            if not isinstance(old, str) or not isinstance(new, str) or not old or not new:
                errors.append("renames 的旧名和新名必须是非空字符串")
            elif old in names:
                errors.append(f"已迁移的名称不能重新登记：{old}")
            elif new not in names:
                errors.append(f"rename 目标不是 marketplace 插件：{old} -> {new}")
    elif renames is not None:
        errors.append("marketplace.json 的 renames 必须是对象")

    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--plugin', help='仅检查指定插件，不要求已登记市场')
    args = parser.parse_args()
    try:
        errors = check(args.plugin)
    except (OSError, ValueError, RuntimeError) as error:
        errors = [str(error)]
    if errors:
        for error in errors:
            print('ERROR:', error if error.isprintable() else repr(error), file=sys.stderr)
        return 1
    print(f"OK: {args.plugin} 插件目录" if args.plugin else "OK: marketplace 与插件目录一致")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
