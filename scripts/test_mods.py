"""在临时仓库测试真实命令行；不读写开发仓库的 index、配置或会话。"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class ModWorkflow(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
        self.env.update(GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull)
        (self.root / 'scripts').mkdir()
        for script in ('mods.py', 'check-mod-manifests.py'):
            shutil.copy(Path(__file__).with_name(script), self.root / 'scripts')
        self.git('init', '-q')
        self.market = self.root / '.claude-plugin/marketplace.json'
        self.market.parent.mkdir()
        self.market.write_text(json.dumps({'name': 'sample', 'plugins': [], 'renames': {'old': 'sample-mod'}}))
        for page in ('README.md', 'README.zh-CN.md'):
            (self.root / page).write_text('claude plugin install sample-mod@sample --scope user\n')
        self.mod = self.root / 'plugins/sample-mod'
        self.manifest = self.mod / '.claude-plugin/plugin.json'

    def git(self, *args):
        return subprocess.check_output(['git', *args], cwd=self.root, env=self.env, text=True).strip()

    def cli(self, *args, error=None):
        result = subprocess.run([sys.executable, '-I', 'scripts/mods.py', *args], cwd=self.root, env=self.env,
                                capture_output=True, text=True)
        output = result.stdout + result.stderr
        self.assertNotIn('Traceback', output)
        if error is not None:
            self.assertNotEqual(result.returncode, 0, output)
            self.assertIn(error, output)
        else:
            self.assertEqual(result.returncode, 0, output)
        return output

    def baseline(self, version='0.1.0'):
        self.cli('new', 'sample-mod')
        self.set_version(version)
        market = json.loads(self.market.read_text())
        market['plugins'].append({'name': 'sample-mod', 'source': './plugins/sample-mod'})
        self.market.write_text(json.dumps(market))
        self.git('add', '.')
        return self.git('write-tree')

    def set_version(self, version):
        manifest = json.loads(self.manifest.read_text())
        manifest['version'] = version
        self.manifest.write_text(json.dumps(manifest))

    def test_isolated_addition(self):
        before = self.market.read_bytes()
        self.cli('new', 'sample-mod')
        self.assertEqual(before, self.market.read_bytes())
        self.assertTrue((self.mod / 'tests/register.test.ts').is_file())
        self.cli('check', 'sample-mod', '--static')
        self.cli('check', '--static', error='未登记')
        self.set_version('0.2.0')
        self.cli('new', 'sample-mod', error='已存在')
        self.assertEqual(json.loads(self.manifest.read_text())['version'], '0.2.0')

    def test_invalid_and_retired_ids(self):
        for name in ('../outside', 'Bad_ID', 'old', 'a--b'):
            with self.subTest(name=name):
                self.cli('new', name, error='名称')
                self.assertFalse((self.root / 'plugins' / name).exists())

    def test_worker_scope_includes_untracked_and_staged(self):
        base = self.baseline()
        (self.root / 'other.md').write_text('别的任务\n')
        for staged in (False, True):
            if staged:
                self.git('add', 'other.md')
            self.cli('check', 'sample-mod', '--static', '--base', base, error='other.md')
        self.cli('check', '--static', '--base', base)

    def test_docs_and_tests_do_not_require_a_release(self):
        base = self.baseline()
        for file in ('README.md', 'tests/register.test.ts', 'hooks/core.test.tsx'):
            with (self.mod / file).open('a') as stream:
                stream.write('// 修改测试说明\n')
        self.cli('check', '--static', '--base', base)

    def test_runtime_requires_strict_semver_increase(self):
        base = self.baseline('0.1.0-rc.9')
        (self.mod / 'hooks/core.ts').write_text('export const answer = 42\n')
        for version in ('0.1.0-rc.9', '0.1.0-rc.9+local', '0.1.0-rc.8'):
            self.set_version(version)
            self.cli('check', '--static', '--base', base, error='升版')
        for version in ('0.1.0-rc.10', '0.1.0', '0.2.0'):
            self.set_version(version)
            self.cli('check', '--static', '--base', base)

    def test_deleted_assets_and_config(self):
        self.baseline()
        asset = self.mod / 'asset.txt'
        asset.write_text('sample')
        self.git('add', '.')
        base = self.git('write-tree')
        asset.unlink()
        self.cli('check', '--static', '--base', base, error='升版')
        asset.write_text('sample')
        data = json.loads(self.manifest.read_text())
        self.manifest.write_text(json.dumps({**data, 'userConfig': {}}))
        self.cli('check', '--static', '--base', base, error='升版')

    def test_distribution_contract(self):
        self.baseline()
        (self.mod / 'hooks/register.js').touch()
        self.cli('check', '--static', error='register.js')
        (self.mod / 'hooks/register.js').unlink()
        (self.mod / 'hooks/hooks.json').write_text('{"modules":["./../../../scripts/mods.py"]}')
        self.cli('check', '--static', error='插件内')

    def test_homepage_drift_is_an_integration_error(self):
        self.baseline()
        (self.root / 'README.zh-CN.md').write_text('claude plugin install ghost@sample\n')
        self.cli('check', 'sample-mod', '--static')
        output = self.cli('check', '--static', error='README.zh-CN.md 缺少 sample-mod@sample')
        self.assertIn('未登记的插件：ghost', output)

    def test_large_source_is_a_review_hint_not_a_rejection(self):
        base = self.baseline()
        self.set_version('0.1.1')
        (self.mod / 'hooks/core.ts').write_text('// 逻辑\n' * 401)
        (self.mod / 'hooks/core.test.ts').write_text('// 测试\n' * 401)
        output = self.cli('check', '--static', '--base', base)
        self.assertIn('core.ts 从 0 增至 401 行', output)
        self.assertNotIn('core.test.ts', output)

    def test_missing_declarations_stop_before_compilation(self):
        self.baseline()
        self.cli('check', '--types', error='claude --plugin-dir ./plugins/sample-mod')
        self.assertFalse(list(self.mod.rglob('*.js')))

    def test_only_integrator_checks_registration(self):
        base = self.baseline()
        self.cli('new', 'second-mod')
        self.cli('check', 'second-mod', '--base', base, '--static')
        self.cli('check', '--base', base, '--static', error='未登记到 marketplace：second-mod')
        data = json.loads(self.market.read_text())
        data['plugins'].append({'name': 'second-mod', 'source': './plugins/second-mod'})
        self.market.write_text(json.dumps(data))
        for page in ('README.md', 'README.zh-CN.md'):
            with (self.root / page).open('a') as stream:
                stream.write('claude plugin install second-mod@sample --scope user\n')
        self.cli('check', '--base', base, '--static')
        self.cli('check', 'second-mod', '--base', base, '--static', error='超出')

    def test_market_ids_follow_scaffold_rules_before_command_hints(self):
        self.baseline()
        data = json.loads(self.market.read_text())
        data['plugins'][0]['name'] = 'bad;name'
        self.market.write_text(json.dumps(data))
        output = self.cli('check', '--types', error='插件名称不合法')
        self.assertNotIn('--plugin-dir', output)

    def test_diagnostics_escape_control_characters(self):
        base = self.baseline()
        (self.root / 'other\x1b[0m.md').touch()
        output = self.cli('check', 'sample-mod', '--static', '--base', base, error='other')
        self.assertNotIn('\x1b', output)
        data = json.loads(self.market.read_text())
        data['renames']['old\x1b[0m'] = 'unknown'
        self.market.write_text(json.dumps(data))
        output = self.cli('check', '--static', error='rename')
        self.assertNotIn('\x1b', output)

    def test_hook_cannot_use_version_exempt_location(self):
        self.baseline()
        hooks = self.mod / 'hooks/hooks.json'
        entry = self.mod / 'tests/entry.ts'
        entry.touch()
        (self.mod / 'hooks/entry.test.ts').touch()
        (self.mod / 'hooks/link.ts').symlink_to(entry)
        for module in ('./../tests/entry.ts', './link.ts', './entry.test.ts'):
            with self.subTest(module=module):
                hooks.write_text(json.dumps({'modules': [module]}))
                target = self.mod / 'hooks' / module
                self.git('add', '.')
                base = self.git('write-tree')
                target.write_text('// 仅改入口\n')
                self.cli('check', '--static', '--base', base, error='hooks module')
                target.write_text('')

    def test_missing_baseline_fails_closed(self):
        self.baseline()
        self.cli('check', '--static', '--base', 'missing-reference', error='基准')


if __name__ == '__main__':
    unittest.main()
