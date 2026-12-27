"""旧编辑器必须在真实 PTY 上立即退出，不读草稿、不接管终端。"""
import os
from pathlib import Path
import pty
import select
import subprocess
import tempfile
import termios

LAUNCHER = Path(__file__).resolve().parents[1] / 'plugins/prompt-studio/native/prompt-studio-editor'

with tempfile.TemporaryDirectory(prefix='studio-tty-') as folder:
    draft = Path(folder) / '合成 draft.txt'
    original = b'QA-only\n'
    draft.write_bytes(original)
    master, slave = pty.openpty()
    try:
        before = termios.tcgetattr(slave)
        os.write(master, b'queued input\n')
        for arg in (draft, '--prepare', '--self-test'):
            result = subprocess.run([LAUNCHER, arg], stdin=slave, capture_output=True, timeout=3)
            assert result.returncode == 69 and b'bundled editor disabled' in result.stderr
            assert not result.stdout and termios.tcgetattr(slave) == before
        assert select.select([slave], [], [], 1)[0] and os.read(slave, 128) == b'queued input\n'
        os.write(master, b'next input\n')
        assert select.select([slave], [], [], 1)[0] and os.read(slave, 128) == b'next input\n'
        assert draft.read_bytes() == original
    finally:
        os.close(master)
        os.close(slave)
print('PASS: retired editor did not read the draft or intercept PTY input')
