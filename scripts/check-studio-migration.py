#!/usr/bin/env python3
"""Offline macOS acceptance check for Claude Code 2.1.358 plugin renames.

Run with python3; pass --claude /absolute/path/to/claude if needed.
Each case uses an independent config and leaves evidence in /private/tmp.
Exit bits: 1 = automatic path failed; 2 = explicit-install path failed.
Use --mode auto or --mode manual to run either path separately.
"""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

MARKET = "studio-migration-fixture"
OLD, NEW = "image-preview", "prompt-studio"
OLD_ID, NEW_ID = (f"{name}@{MARKET}" for name in (OLD, NEW))
SANDBOX = "/usr/bin/sandbox-exec"


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")


def load(path):
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def runtime_files(root):
    files = {}
    for path in root.rglob("*"):
        relative = path.relative_to(root)
        if relative.parts[:2] == (".claude-plugin", "types") or any(
                part in {".git", ".claude", "node_modules", "__pycache__"} for part in relative.parts):
            continue
        if path.name in {".DS_Store", "README.md", "LICENSE", "tsconfig.json"} or ".test." in path.name:
            continue
        if path.is_symlink():
            raise RuntimeError(f"unexpected symlink in plugin payload: {path}")
        if path.is_file():
            files[relative] = path
    return files


class Case:
    def __init__(self, binary, scope, enabled, mode, new_plugin):
        self.root = Path(tempfile.mkdtemp(prefix=f"studio-{mode}-{scope}-{enabled}-", dir="/private/tmp"))
        print(f"\n{mode=} {scope=} {enabled=} evidence={self.root}", flush=True)
        self.binary, self.scope, self.enabled = binary, scope, enabled
        self.new_plugin = new_plugin
        self.new_version = load(new_plugin / ".claude-plugin/plugin.json")["version"] if new_plugin else "0.3.1"
        self.home, self.config, self.project, self.market, self.tmp = (
            self.root / name for name in ("home", "config", "project", "market", "tmp")
        )
        for directory in (self.home, self.config, self.project, self.market, self.tmp):
            directory.mkdir()
        real_home = Path.home().resolve()
        literal = lambda path: json.dumps(str(path))
        self.profile = f'''(version 1)
(allow default)
(deny network*)
(deny mach-lookup)
(deny file-read* (subpath {literal(real_home)})
  (subpath "/Library/Application Support/ClaudeCode")
  (subpath "/Library/Managed Preferences"))
(allow file-read* (literal {literal(binary)}))
(deny file-write*)
(allow file-write* (subpath {literal(self.root)}) (literal "/dev/null"))
'''
        self.env = {
            "HOME": str(self.home), "CFFIXED_USER_HOME": str(self.home),
            "CLAUDE_CONFIG_DIR": str(self.config), "XDG_CONFIG_HOME": str(self.home / ".config"),
            "XDG_CACHE_HOME": str(self.home / ".cache"), "TMPDIR": str(self.tmp),
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "TERM": "dumb", "NO_COLOR": "1",
            "DISABLE_AUTOUPDATER": "1", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
            "CLAUDE_CODE_SKIP_KEYCHAIN": "1", "GIT_CONFIG_NOSYSTEM": "1",
        }
        self.counter = 0
        self.real_home = real_home

    def run(self, executable, *args, required=True):
        self.counter += 1
        result = subprocess.run(
            [SANDBOX, "-p", self.profile, str(executable), *args], env=self.env,
            cwd=self.project, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30,
        )
        dump(self.root / f"command-{self.counter:02}.json", {
            "argv": [str(executable), *args], "exitCode": result.returncode,
            "stdout": result.stdout, "stderr": result.stderr,
        })
        label = ' '.join(args[:4]) if executable == self.binary else Path(executable).name
        print(f"  {self.counter:02} {label}: exit {result.returncode}", flush=True)
        if required and result.returncode != 0:
            raise RuntimeError((result.stderr or result.stdout).strip())
        return result

    def cli(self, *args, required=True):
        return self.run(self.binary, *args, required=required)

    def isolation(self):
        # Test the same profile used for every Claude process; socket creation, not a remote request.
        if self.root.stat().st_mode & 0o077 or self.config == self.home / ".claude":
            raise RuntimeError("temporary directory is not private or config is not explicit")
        self.run("/usr/bin/perl", "-MSocket", "-MErrno=EPERM,EACCES", "-e", """
            die 'wrong config' unless $ENV{CLAUDE_CONFIG_DIR} eq $ARGV[1];
            die 'wrong HOME' unless $ENV{HOME} eq $ARGV[2];
            opendir(my $home, $ARGV[0]) and die 'real HOME readable';
            die 'unexpected HOME check error' unless $! == EPERM || $! == EACCES;
            # Seatbelt may allow socket creation but must reject an outbound connect.
            if (socket(my $sock, AF_INET, SOCK_STREAM, 0)) {
                connect($sock, sockaddr_in(9, inet_aton('127.0.0.1'))) and die 'network allowed';
                die "network not proven blocked: $!" unless $! == EPERM || $! == EACCES;
            } else { die "socket check failed: $!" unless $! == EPERM || $! == EACCES; }
        """, str(self.real_home), str(self.config), str(self.home))
        version = self.cli("--version").stdout.strip()
        if version.split()[:1] != ["2.1.358"]:
            raise RuntimeError(f"expected Claude Code 2.1.358; got {version!r}")
        if self.entries():
            raise RuntimeError("fresh config shows non-builtin installed plugins")

    def fixture(self, name, version):
        plugin = self.market / name
        if name == NEW and self.new_plugin:
            for relative, source in runtime_files(self.new_plugin).items():
                target = plugin / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, target)
            manifest = load(plugin / ".claude-plugin/plugin.json")
            if (manifest.get("name"), manifest.get("version")) != (name, version):
                raise RuntimeError(f"--new-plugin must be {name} {version}")
        else:
            dump(plugin / ".claude-plugin/plugin.json", {
                "name": name, "version": version, "description": "Synthetic migration fixture",
                "userConfig": {"window": {"type": "boolean", "default": True,
                                          "title": "Window", "description": "Use a window"}},
            })
            skills = plugin / "skills/fixture"
            skills.mkdir(parents=True)
            (skills / "SKILL.md").write_text(
                "---\nname: fixture\ndescription: Synthetic fixture\n---\nNever invoked.\n", encoding="utf-8"
            )
        marketplace = {
            "name": MARKET, "owner": {"name": "Fixture"}, "description": "Offline migration fixture",
            "plugins": [{"name": name, "source": f"./{name}", "version": version}],
        }
        if name == NEW:
            marketplace["renames"] = {OLD: NEW}
        dump(self.market / ".claude-plugin/marketplace.json", marketplace)

    def entries(self):
        return [entry for entry in json.loads(self.cli("plugin", "list", "--json").stdout)
                if not entry["id"].endswith("@builtin")]

    def disk_state(self):
        return {
            "settings": {
                "user": load(self.config / "settings.json"),
                "project": load(self.project / ".claude/settings.json"),
                "local": load(self.project / ".claude/settings.local.json"),
            },
            "installed": load(self.config / "plugins/installed_plugins.json"),
            "cacheManifests": {
                str(path.relative_to(self.config)): load(path)
                for path in sorted((self.config / "plugins/cache" / MARKET).glob("*/*/.claude-plugin/plugin.json"))
            },
        }

    def snapshot(self, label):
        before_list = self.disk_state()
        entries = self.entries()
        after_list = self.disk_state()
        settings, installed = after_list["settings"], after_list["installed"]
        configs = {}
        for plugin_id in (OLD_ID, NEW_ID):
            result = self.cli("plugin", "configure", plugin_id, required=False)
            configs[plugin_id] = {"exitCode": result.returncode, "stdout": result.stdout, "stderr": result.stderr}
        dump(self.root / f"{label}.json", {
            "beforeList": before_list, "entries": entries, "settings": settings,
            "installed": installed, "cacheManifests": after_list["cacheManifests"], "configure": configs,
        })
        for entry in entries:
            print(f"    {label}: {entry['id']} scope={entry['scope']} enabled={entry['enabled']} "
                  f"version={entry['version']} installPath={entry.get('installPath')}")
        records = installed.get("plugins", {})
        print(f"    {label}: installed registry IDs={list(records)}", flush=True)
        return entries, settings, records

    def verify(self, snapshot, name, version):
        entries, settings, records = snapshot
        plugin_id = f"{name}@{MARKET}"
        problems = []
        flags = settings[self.scope].get("enabledPlugins", {})
        if flags.get(plugin_id) is not self.enabled:
            problems.append(f"{self.scope} enabledPlugins expected {plugin_id}={self.enabled}, got {flags}")
        if name == NEW and OLD_ID in flags:
            problems.append("old ID still in enabledPlugins")
        options = settings["user"].get("pluginConfigs", {})
        if name == NEW and OLD_ID in options:
            problems.append("old ID still in pluginConfigs")
        if options.get(plugin_id, {}).get("options", {}).get("window") is not False:
            problems.append(f"user settings lack {plugin_id} window=false; pluginConfigs={options}")
        if set(records) != {plugin_id}:
            problems.append(f"installed registry expected only {plugin_id}, got {list(records)}")
        if len(entries) != 1 or entries[0]["id"] != plugin_id:
            problems.append(f"expected only {plugin_id}, got {[entry['id'] for entry in entries]}")
            return problems
        entry = entries[0]
        if (entry["scope"], entry["enabled"], entry["version"]) != (self.scope, self.enabled, version):
            problems.append(f"wrong installation metadata: {entry}")
        if not entry.get("installPath"):
            return problems + ["installPath is missing"]
        path = Path(entry["installPath"]).resolve()
        expected = self.config / "plugins/cache" / MARKET / name / version
        if path != expected:
            return problems + [f"installPath is {path}; expected {expected}"]
        registry = records.get(plugin_id, [])
        project_path = str(self.project) if self.scope == "project" else None
        if len(registry) != 1 or (
            registry[0].get("scope"), registry[0].get("version"),
            registry[0].get("installPath"), registry[0].get("projectPath"),
        ) != (self.scope, version, str(path), project_path):
            problems.append(f"registry scope/version/path mismatch: {registry}")
        manifest = load(path / ".claude-plugin/plugin.json")
        if (manifest.get("name"), manifest.get("version")) != (name, version):
            problems.append(f"wrong or missing manifest at installPath: {path}")
        return problems

    def prepare(self):
        self.isolation()
        if self.scope == "project":
            self.run("/usr/bin/git", "init", "--quiet")  # No commits or remotes.
        self.fixture(OLD, "0.2.6")
        self.cli("plugin", "marketplace", "add", str(self.market))
        self.cli("plugin", "install", OLD_ID, "--scope", self.scope, "--config", "window=false")
        if not self.enabled:
            self.cli("plugin", "disable", OLD_ID, "--scope", self.scope)
        problems = self.verify(self.snapshot("baseline"), OLD, "0.2.6")
        if problems:
            raise RuntimeError(f"invalid baseline: {'; '.join(problems)}")
        self.fixture(NEW, self.new_version)
        self.cli("plugin", "validate", str(self.market))
        self.cli("plugin", "marketplace", "update", MARKET)
    def check_auto(self):
        after_refresh = self.snapshot("after-marketplace-update")
        # Probe both documented explicit update entry points without installing the new ID manually.
        old_update = self.cli("plugin", "update", OLD_ID, "--scope", self.scope, required=False)
        after_old = self.snapshot("after-old-id-update")
        new_update = self.cli("plugin", "update", NEW_ID, "--scope", self.scope, required=False)
        after_new = self.snapshot("after-new-id-update")
        stages = (
            ("marketplace refresh", after_refresh),
            (f"old-ID update (exit {old_update.returncode})", after_old),
            (f"new-ID update (exit {new_update.returncode})", after_new),
        )
        for label, snapshot in stages:
            problems = self.verify(snapshot, NEW, self.new_version)
            print(f"  {label}: {'; '.join(problems) if problems else 'PASS'}", flush=True)
        return not self.verify(after_new, NEW, self.new_version)

    def check_manual(self, install_disabled):
        state = self.disk_state()
        window = state["settings"]["user"]["pluginConfigs"][OLD_ID]["options"]["window"]
        if window is not False:
            raise RuntimeError("old window preference is not false")
        if not self.enabled and not install_disabled:
            snapshot = self.snapshot("manual-skipped-disabled")
            problems = self.verify(snapshot, OLD, "0.2.6")
            _, settings, _ = snapshot
            if any(NEW_ID in layer.get("enabledPlugins", {}) or NEW_ID in layer.get("pluginConfigs", {})
                   for layer in settings.values()):
                problems.append("new ID unexpectedly appears in settings")
            print(f"  disabled policy: {'; '.join(problems) if problems else 'PASS (no install; old state unchanged)'}",
                  flush=True)
            return not problems

        scope = ("--scope", self.scope)
        self.cli("plugin", "install", NEW_ID, *scope, "--config", f"window={json.dumps(window)}")
        dump(self.root / "manual-immediately-after-install.json", self.disk_state())
        if not self.enabled:
            # install enables the ID; this opt-in only tests restoring the final disabled state.
            self.cli("plugin", "disable", NEW_ID, *scope)
        state = self.disk_state()
        if OLD_ID in state["installed"].get("plugins", {}):
            self.cli("plugin", "uninstall", OLD_ID, *scope)
        final = self.snapshot("manual-final")
        problems = self.verify(final, NEW, self.new_version)
        expected = self.market / NEW
        installed = self.config / "plugins/cache" / MARKET / NEW / self.new_version
        source_files, installed_files = runtime_files(expected), runtime_files(installed)
        missing = sorted(map(str, source_files.keys() - installed_files.keys()))
        extra = sorted(map(str, installed_files.keys() - source_files.keys()))
        different = sorted(str(relative) for relative in source_files.keys() & installed_files.keys()
                           if source_files[relative].read_bytes() != installed_files[relative].read_bytes()
                           or (source_files[relative].stat().st_mode ^ installed_files[relative].stat().st_mode) & 0o111)
        dump(self.root / "manual-file-check.json", {
            "source": str(expected), "installed": str(installed),
            "expectedFiles": sorted(map(str, source_files)), "missing": missing,
            "extra": extra, "different": different,
        })
        if not source_files or missing or extra or different:
            problems.append(f"payload mismatch: missing={missing}, extra={extra}, different={different}")
        print(f"  explicit install: {'; '.join(problems) if problems else f'PASS ({len(source_files)} files)'}", flush=True)
        return not problems


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--claude", default=shutil.which("claude"))
    parser.add_argument("--mode", choices=("both", "auto", "manual"), default="both")
    parser.add_argument("--new-plugin", type=Path, help="read-only source directory for the target Prompt Studio version")
    parser.add_argument("--install-disabled", action="store_true",
                        help="also test explicit install followed by disable; install briefly enables the new ID")
    args = parser.parse_args()
    if sys.platform != "darwin" or not os.access(SANDBOX, os.X_OK) or not args.claude:
        parser.error("macOS sandbox-exec and a Claude Code executable are required; no unsandboxed fallback")
    binary = Path(args.claude).resolve(strict=True)
    new_plugin = args.new_plugin.resolve() if args.new_plugin else None
    if new_plugin and not (new_plugin / ".claude-plugin/plugin.json").is_file():
        parser.error("--new-plugin must name a plugin directory with a manifest")
    status = 0
    for mode, bit in (("auto", 1), ("manual", 2)):
        if args.mode not in ("both", mode):
            continue
        for scope in ("user", "project"):
            for enabled in (True, False):
                try:
                    case = Case(binary, scope, enabled, mode, new_plugin)
                    case.prepare()
                    passed = case.check_auto() if mode == "auto" else case.check_manual(args.install_disabled)
                    if not passed:
                        status |= bit
                except (RuntimeError, OSError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
                    print(f"  ERROR: {error}", file=sys.stderr, flush=True)
                    status |= bit
        print(f"{mode}: {'FAIL' if status & bit else 'PASS'} (exit bit {bit})", flush=True)
    return status


if __name__ == "__main__":
    sys.exit(main())
