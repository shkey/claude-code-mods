"""真实终端回归：仅使用合成草稿和回环地址；需已信任的开发工作树及 pexpect。"""
import base64
import json
import os
import tempfile
from pathlib import Path
import re
import struct
import sys
import time
import zlib
import uuid
from datetime import datetime, timezone

import pexpect

ROOT = Path(__file__).resolve().parents[1]
RAW = '\n'.join(f'QA-TEST-LINE-{i}' for i in range(8))


A = '\n'.join(f'ALPHA-{i}-中文' for i in range(9))
B = '\n'.join(f'BETA-{i}-🌱' for i in range(16))


def mixed(width, mode):
    with tempfile.TemporaryDirectory(prefix='studio-mixed-') as folder:
        image = Path(folder) / 'red.png'
        image.write_bytes(base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'))
        if mode == 'switch':
            # 合成蓝色 PNG，与旧会话的红色像素区分开。
            def chunk(tag, data):
                return struct.pack('>I',len(data)) + tag + data + struct.pack('>I',zlib.crc32(tag+data))
            blue = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR',struct.pack('>2I5B',1,1,8,2,0,0,0))
            blue += chunk(b'IDAT',zlib.compress(b'\0\0\0\xff')) + chunk(b'IEND',b'')
            image.with_name('blue.png').write_bytes(blue)
        exercise(width, image=image, mode=mode)


def exercise(width, *, image=None, mode='single'):
    with tempfile.TemporaryDirectory(prefix='studio-repl-') as tmp:
        run_repl(width, Path(tmp).resolve(), image=image, mode=mode)


def history_fixture(fixture, config, project, image):
    # 只在临时配置中创建合成存档。来源字段按 2.1.358 的终端输入记录构造。
    sid, uid = str(uuid.uuid4()), str(uuid.uuid4())
    name = re.sub('[^a-zA-Z0-9]', '-', str(project))
    history = config / 'projects' / name / f'{sid}.jsonl'
    history.parent.mkdir(parents=True)
    store = fixture / f'claude-{os.getuid()}' / name / sid / 'images'
    store.mkdir(parents=True)
    png = image.read_bytes()
    (store / '1.png').write_bytes(png)
    meta = dict(sessionId=sid, cwd=str(project), timestamp=datetime.now(timezone.utc).isoformat(),
                version='2.1.358', isSidechain=False, userType='external')
    content = [dict(type='text', text='QA-HISTORY [Image #1]'),
               dict(type='image', source=dict(type='base64', media_type='image/png', data=base64.b64encode(png).decode()))]
    user = dict(meta, type='user', parentUuid=None, uuid=uid, origin={'kind':'human'}, promptSource='typed',
                turnOrigin='human', imagePasteIds=[1], message=dict(role='user', content=content))
    answer = '\n'.join(f'QA-ANSWER-{i}' for i in range(13))
    reply = dict(meta, type='assistant', parentUuid=uid, uuid=str(uuid.uuid4()),
                 message=dict(id='msg_test', type='message', role='assistant', content=[dict(type='text', text=answer)],
                              stop_reason='end_turn', usage=dict(input_tokens=1, output_tokens=1)))
    history.write_text(json.dumps(user)+'\n'+json.dumps(reply)+'\n')
    return sid


def solid_pixels(frame, color):
    # 历史卡片和草稿小图设置前景、背景的次序不同。两色都必须紧邻同一段像素。
    pixels = re.findall(r'\x1b\[([34]8);2;(\d+;\d+;\d+)m\x1b\[([34]8);2;(\d+;\d+;\d+)m▀+', frame)
    return bool(pixels) and all(a != b and x == y == color for a,x,b,y in pixels)


def run_repl(width, fixture, *, image, mode):
    project = fixture / 'project'
    if mode == 'long-path':
        project = project / ('qa-'*60) / ('pq-'*60)
    project.mkdir(parents=True)
    config = fixture / 'config'
    config.mkdir()
    # 只初始化新建的合成工作区，不读取或更改用户的信任记录。
    profile = json.dumps({'hasCompletedOnboarding': True, 'theme': 'dark',
                          'projects': {str(project): {'hasTrustDialogAccepted': True}}})
    (config / '.claude.json').write_text(profile)
    (fixture / '.claude.json').write_text(profile)
    settings = {'tui':'fullscreen', 'enabledPlugins':{
        'image-preview@claude-code-mods':False, 'image-preview@better-claude':False,
        'prompt-studio@claude-code-mods':False}}
    editor = f'{sys.executable} -I "{Path(__file__).resolve()}" --check {mode}'
    # 隔离用户配置和会话，仅保留工具搜索路径与 locale；不继承认证、网关或会话环境。
    env = {key:os.environ[key] for key in ('PATH','LANG','LC_ALL') if key in os.environ}
    env.update(HOME=str(fixture), CFFIXED_USER_HOME=str(fixture), CLAUDE_CONFIG_DIR=str(config),
               TERM='xterm-256color', ANTHROPIC_BASE_URL='http://127.0.0.1:1',
               CLAUDE_CODE_SKIP_KEYCHAIN='1', TMPDIR=str(fixture),
               DISABLE_AUTOUPDATER='1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC='1', VISUAL=editor, EDITOR=editor)
    if image:
        # 模拟 SSH 环境，不弹出系统窗口，验收终端实际绘制像素。
        env.update(SSH_TTY='qa', COLORTERM='truecolor', CLAUDE_CODE_TMPDIR=str(fixture))
    env.update(PROMPT_STUDIO_PREVIEW='2', PROMPT_STUDIO_EXCERPT='1', PROMPT_STUDIO_EDIT='block')
    sid = history_fixture(fixture, config, project, image) if mode in ('history','resume') else ''
    resume = ['--resume', sid] if mode == 'history' else []
    mods = ['prompt-studio']
    if mode == 'combo':
        mods = ['status-band', 'prompt-studio', 'turn-compass']
        if width < 100:
            mods.reverse()
    plugin_args = [arg for mod in mods for arg in ('--plugin-dir', str(ROOT/'plugins'/mod))]
    c = pexpect.spawn('claude', [*resume,
        '--strict-mcp-config', '--setting-sources', '', *plugin_args,
        '--settings', json.dumps(settings)], cwd=str(project), env=env, dimensions=(32,width),
        encoding='utf-8',codec_errors='replace',timeout=6)

    arrows = []
    header_rows = []
    buffer_columns = []
    last_frame = ''
    def step(keys='', wait=.6):
        nonlocal last_frame
        if keys:
            c.send(keys)
        end = time.monotonic()+wait
        out = ''
        while time.monotonic() < end:
            try:
                out += c.read_nonblocking(65536,timeout=max(.01,end-time.monotonic()))
            except (pexpect.TIMEOUT,pexpect.EOF):
                break
        if mode == 'buffer':
            matches = re.findall(r'\r\x1b\[(\d+)C(?:\x1b\[[\d;]*m|\x1b\[1B)*STUDIO-ORIGINAL',out)
            buffer_columns.extend(int(x)+1 for x in matches)
        # 用户已有停靠宽度优先于插件的列数请求，以实际绘制的第一个箭头为准。
        arrows.extend(int(x) for x in re.findall(r'\x1b\[(\d+)G(?:\x1b\[[\d;]*m)*‹',out))
        if '‹' in out:
            frame = out[:out.rindex('‹')].split('\x1b[H')[-1]
            header_rows.append(1+sum(map(int,re.findall(r'\x1b\[(\d+)B',frame))))
        last_frame = out
        text = re.sub(r'\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\a]*?\a|[()][AB0])','',out)
        if 'Trust this repository' in text or 'Yes, I trust' in text:
            raise RuntimeError('需要用户自行确认仓库信任')
        return re.sub(r'\s+','',text)

    click = '\x1b[<0;4;27M\x1b[<0;4;27m'
    try:
        ready = step(wait=2.8)
        if not c.isalive():
            raise RuntimeError(f'Claude Code exited during startup: {ready[-350:]}')
        if mode == 'buffer':
            assert 'STUDIO-ORIGINAL' in step('STUDIO-ORIGINAL')
            step('\x18',.1)
            opened = step('e',1)
            assert 'Copyedits' in opened and buffer_columns, opened[-200:]
            # Enter still belongs to the composer before clicking the field.
            assert 'Clicktheeditor' in step('\r',1), '面板未聚焦时未拦截回车'
            x = buffer_columns[-1]+2
            step(f'\x1b[<0;{x};4M\x1b[<0;{x};4m')
            assert 'QA-BUFFER-' in step('QA-BUFFER-'), '面板未收到输入'
            step('\x1b')
            assert 'STUDIO-CHECK-OK' in step('\x07',1.5), '修改了原始草稿'
            assert 'Selected' in step('\x1b[17~'), 'F6 未选中草稿'
            replaced = step('替换')
            assert '替换' in replaced and 'STUDIO-ORIGINAL' not in replaced, '未显示替换后的草稿'
            assert 'STUDIO-ORIGINAL' in step('\x1f'), '宿主撤销未恢复原稿'
            assert 'STUDIO-CHECK-OK' in step('\x07',1.5), '全选替换撤销后草稿字节变化'
            print('PASS: 编辑缓冲不回写、失焦回车不提交、F6 替换与宿主撤销正常')
            return
        def tap(x,y,wait=.8):
            return step(f'\x1b[<0;{x};{y}M\x1b[<0;{x};{y}m',wait)

        def paste(text):
            return step('\x1b[200~'+text+'\x1b[201~',.8)

        def folded(page, slot):
            assert 'STUDIO-CHECK' not in page and 'Saveandclose' not in page, page[-260:]
            assert slot in page, page[-260:]

        if mode == 'combo':
            assert 'SESSION' in ready and 'CONTEXT' in ready, ready[-350:]
            assert '/compass' in step('/compass demo'), '未识别 Compass 命令'
            demo = step('\r', 1)
            assert '示例' in demo and '导出' in demo, demo[-350:]
            inserted = paste(str(image))
            assert '[Image#1]' in inserted, inserted[-350:]
            # 多个插件共用滚动区，不假定标签紧贴某个状态行。只在看到合成图像后点击。
            for row in range(27, 12, -1):
                card = step(f'\x1b[<35;4;{row}M', .25)
                if 'PNG' in card and solid_pixels(last_frame, '255;0;0'):
                    break
            else:
                raise AssertionError(f'{width} 列：未找到可悬停的图片标签：{inserted[-350:]}')
            step(f'\x1b[<35;65;{row}M', .4)
            pane = tap(4, row, 1.4)
            assert 'PNG' in pane and solid_pixels(last_frame, '255;0;0'), pane[-240:]
            print(f'PASS: {width} 列，状态带、离线候选、附件行共存，第 {row} 行悬停和点击均显示红色像素')
            return
        if sid:
            if mode == 'resume':
                assert '/resume' in step('/resume '+sid,1), '未识别恢复命令'
                ready = step('\r',3)
            assert 'QA-HISTORY' in ready and 'QA-ANSWER-12' in ready, '未恢复合成存档'
            # 顶部提示行的数量由宿主决定，分别命中正文首行和下一行的图片列表。
            for row in range(1,17):
                card = step(f'\x1b[<35;17;{row}M',.25)
                if 'PNG' not in card:
                    continue
                assert solid_pixels(last_frame,'255;0;0'), '历史首行未显示红色像素'
                step(f'\x1b[<35;65;{row}M',.4)
                listed = step(f'\x1b[<35;7;{row+1}M',.6)
                assert 'PNG' in listed and solid_pixels(last_frame,'255;0;0'), '历史列表未显示红色像素'
                method = '--resume' if mode == 'history' else '/resume'
                print(f'PASS: {method} 恢复合成存档，首行与图片列表悬停均显示红色像素')
                return
            raise AssertionError('历史图片悬停未出现卡片')
        if mode == 'switch':
            def preview(path, color):
                paste(A)
                inserted = paste(str(path))
                label = re.search(r'\[Image#(\d+)\]',inserted)
                assert label, inserted[-200:]
                picture = step('\x1b[<35;14;27M',1)
                assert solid_pixels(last_frame,color), (color,picture[-250:])
                step('\x1b[<35;65;27M',.4)
                return label[1]

            old_number = preview(image,'255;0;0')
            before = {p.parent for p in fixture.glob(f'claude-*/**/images/{old_number}.png')}
            assert len(before) == 1, '未找到旧会话的合成图片目录'
            assert 'Selected' in step('\x1b[17~')
            step('\x7f')  # 用原生删除清空合成草稿，再输入宿主斜杠命令。
            command = step('/clear')
            assert '/clear' in command, command[-250:]
            clear = step('\r',1.4)
            number = preview(image.with_name('blue.png'),'0;0;255')
            after = {p.parent for p in fixture.glob(f'claude-*/**/images/{number}.png')}
            assert after - before, f'未取得新会话的图片目录：{clear[-260:]!r}'
            print(f'PASS: 真实 /clear 后再次粘贴，图片 #{old_number} → #{number}，悬停只显示新会话的蓝色图片')
            return
        if mode in ('photo','long-path'):
            assert '[Image#1]' in paste(str(image))
            hovered = step('\x1b[<35;4;27M',1)
            assert '▀' in hovered and 'PNG' in hovered, f'{width} 列，单图悬停没有像素：{hovered[-180:]}'
            step('\x1b[<35;65;27M',.4)
            page = tap(4,27,1.4)
            assert '▀' in page and 'PNG' in page and 'Open' not in page and 'Cannotopen' not in page, page[-250:]
            print(f'PASS: {width} 列，{mode}：SSH 空会话单图悬停及点击均显示像素，无桌面操作')
            return
        if mode == 'hover':
            for text in (A,str(image),B):
                paste(text)

            def move(x):
                shown = step(f'\x1b[<35;{x};27M',.5)
                assert not any(k in shown for k in ('ALPHA-0','BETA-0','Saveandclose','STUDIO-CHECK')), shown[-150:]
                return shown

            assert 'FoldedbyClaudeCode' in move(4)
            picture = move(14)
            assert 'PNG' in picture and '▀' in picture, picture[-180:]
            assert 'FoldedbyClaudeCode' in move(25)
            move(65)
            assert 'FoldedbyClaudeCode' in move(4)
            page = tap(4,27,1.8)
            folded(page,'1/3')
            move(65)
            other = move(25)
            assert 'FoldedbyClaudeCode' in other, f'{width} 列，面板打开时文字提示不可见: {other[-260:]!r}'
            move(65)
            step('\x1b')
            print(f'PASS: {width} 列，图文悬停、像素、移出、重入及与面板共存')
            return
        if mode == 'mixed':
            for text in (A,B,A,str(image)):
                paste(text)
            row = 26 if width == 86 else 27
            picture = tap(34,row)
            assert '4/4' in picture and 'Open' not in picture and '▀' in picture, picture[-180:]
            text = tap(arrows[-1],header_rows[-1],1.5)
            folded(text,'Text#3')
            assert 'Ctrl+G' in text, text[-240:]
            step('\x1b')
            assert 'STUDIO-CHECK-OK' in step('\x07',1.5), '原生编辑器未收到不变的整稿'
            print(f'PASS: {width} 列，图文导航、图片像素、原生 Ctrl+G 逐字读回')
            return
        if mode == 'triple':
            for i, text in enumerate((A,B,A), 1):
                assert f'Text#{i}' in paste(text), f'未出现第 {i} 块'
            for i in (2,1,3):
                folded(tap(10*i-6,27,1.4),f'Text#{i}')
            step('\x1b')
            assert 'STUDIO-CHECK-OK' in step('\x07',1.5), '三块原文变化'
            print(f'PASS: {width} 列，3 块可独立切换、原生编辑器读回原稿')
            return
        pasted = paste(RAW)
        assert '[Text#1]' in pasted and '[Pastedtext#1+7lines]' in pasted, '未出现合成附件'
        for _ in range(2):
            page = step(click,1.4)
            folded(page,'Ctrl+G')
            assert 'QA-TEST-LINE-0' not in page, '未获原文却显示了正文'
            step('\x1b')
        assert 'STUDIO-CHECK-OK' in step('\x07',1.5), '原生编辑器或草稿字节不一致'
        print(f'PASS: {width} 列，折叠块点击、重开、原生编辑器读回原稿')
    finally:
        if c.isalive():
            step('\x03',.2)
            if c.isalive():
                step('\x03',.4)
        c.close(force=True)


if __name__ == '__main__':
    if sys.argv[1:2] == ['--check']:
        expected = {'buffer':'STUDIO-ORIGINAL', 'single':RAW, 'triple':A+B+A, 'mixed':A+B+A+'[Image #4]'}[sys.argv[2]]
        if Path(sys.argv[3]).read_bytes() != expected.encode():
            sys.exit(1)
        print('STUDIO-CHECK-OK',flush=True)
    elif sys.argv[1:] == ['--combo']:
        for width in (164, 86):
            mixed(width, 'combo')
    elif sys.argv[1:] == ['--buffer']:
        exercise(164,mode='buffer')
    elif sys.argv[1:] == ['--long-path']:
        mixed(164,'long-path')
    elif sys.argv[1:] == ['--history']:
        mixed(164,'history')
        mixed(164,'resume')
    elif sys.argv[1:] == ['--switch-image']:
        mixed(164,'switch')
    else:
        args = sys.argv[1:]
        if args and args not in (['--mixed'],['--hover'],['--triple'],['--photo']):
            sys.exit('Usage: check-studio-preview.py [--combo | --buffer | --mixed | --hover | --triple | --photo | --long-path | --history | --switch-image]')
        for cols in (164,86):
            for mode in (args[0][2:],) if args else ('hover','mixed','single','triple','photo'):
                if mode in ('hover','mixed','photo'):
                    mixed(cols,mode)
                else:
                    exercise(cols,mode=mode)
