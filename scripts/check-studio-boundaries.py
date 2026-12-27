"""确认旧启动器的所有入口都拒绝执行，不读取合成草稿。"""
from pathlib import Path
import os
import subprocess
import sys
import tempfile

SCRIPT = Path(__file__).resolve().parents[1] / 'plugins/prompt-studio/native/preview.py'

with tempfile.TemporaryDirectory(prefix='studio-retired-') as folder:
    draft = Path(folder) / 'draft.txt'
    original = b'QA-only\n'
    draft.write_bytes(original)
    env = {**os.environ, 'PROMPT_STUDIO_OWNER': str(os.getpid()),
           'PROMPT_STUDIO_PREVIEW': '2', 'PROMPT_STUDIO_EXCERPT': '1',
           'PROMPT_STUDIO_EDIT': 'block', 'PROMPT_STUDIO_SOCKET': str(Path(folder) / 'unused.sock')}
    for args in ([], ['--read'], ['--excerpt'], ['--edit-block'], ['--editor', str(draft)]):
        result = subprocess.run([sys.executable, '-I', str(SCRIPT), *args],
                                env=env, input=b'QA-only', capture_output=True, timeout=3)
        assert result.returncode == 69 and b'preview launcher disabled' in result.stderr, args
        assert not result.stdout and b'QA-only' not in result.stderr, args
        assert draft.read_bytes() == original
        assert list(Path(folder).iterdir()) == [draft]
print('PASS: all legacy preview entry points fail closed')
