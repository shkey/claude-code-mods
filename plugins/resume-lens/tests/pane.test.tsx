import { test, expect, mock, type TestBody } from 'claude-code/testing'

const id = 'resume-lens'
const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const current = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const fixture = (title: string, text: string) => [
  { type: 'custom-title', customTitle: title },
  { type: 'user', message: { content: text }, timestamp: '2026-01-01T00:00:00Z' },
  { type: 'assistant', message: { model: 'test-model', content: [
    { type: 'tool_use', name: 'Read', input: { file_path: '/src/test.ts' } },
    { type: 'text', text: '回答 ' + text },
  ], usage: { input_tokens: 100, output_tokens: 10 } } },
].map(o => JSON.stringify(o)).join('\n') + '\n'

async function mount($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], columns: number, data: Record<string, string>) {
  const reads: number[] = [], loaded: string[] = [], closed: string[] = []
  const contents = new Map(Object.entries(data).map(([key, text]) => [`/test/${key}.jsonl`, new TextEncoder().encode(text)]))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.info', () => ({ value: { transcriptPath: `/test/${current}.jsonl` } as never }))
  on('session.id', () => ({ value: current }))
  on('session.redact', (_, e) => ({ value: e.text.replace(/private-value/g, '[masked]') }))
  on('fs.exists', () => ({ value: true }))
  on('fs.list', () => ({ value: [...contents].map(([path, bytes], i) => ({
    name: path.slice(6), kind: 'file' as const, isLink: false, mtimeMs: 1000 - i, size: bytes.length,
  })) }))
  on('fs.stat', (_, e) => {
    const bytes = contents.get(e.path)
    if (!bytes) throw new Error('ENOENT')
    return { value: { kind: 'file', isLink: false, size: bytes.length,
      mtimeMs: 1000 - [...contents.keys()].indexOf(e.path) } as never }
  })
  on('fs.read', (_, e) => {
    const from = e.offset ?? 0, bytes = contents.get(e.path)!.subarray(from, from + (e.length ?? Infinity))
    reads.push(bytes.length)
    if (e.as === 'bytes') return { value: { base64: (bytes as Uint8Array & { toBase64(): string }).toBase64() } }
    return { value: new TextDecoder().decode(bytes) }
  })
  on('ui.focus', { plugin: id, component: 'Pane', requestId: id }, (_, e) => {
    return {}
  })
  on('ui.open', (_, e) => {
    expect(e.placement).toBe('full')
    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => { closed.push(e.id); return { value: undefined } })
  on('session.load', (_, e) => {
    loaded.push(e.id!)
    return { skip: 'busy' }
  })
  await $.session.start({ cwd: '/mock', surface: 'terminal', isInteractive: true })
  expect(reads.length).toBe(0)
  await $.command.run({ command: id, args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns } })
  const ui = await $.ui.mount({ plugin: id, component: 'Pane', requestId: id, surface: 'terminal',
    props: { title: id, isFocused: true, placement: 'full', bodyColumns: columns, scroll: { offset: 0, bodyRows: 30 }, view: {} },
    viewport: { columns, rows: 31 } })
  const has = async (text: RegExp) => !!await ui.find({ type: 'Text', text })
  const press = (key: string) => ui.press({ key })
  const click = async (index: number) => {
    const point = { in: 'sessions', button: 'left' as const, x: 2, y: 3 * index + 1 }
    await ui.pointer({ ...point, type: 'down' })
    await ui.pointer({ ...point, type: 'up' })
  }
  return { ui, has, press, reads, loaded, closed, contents, click }
}

test('宽窗预览与筛选联动，同标题按 ID 恢复；拒绝后不关闭', async ($, on) => {
  const { ui, has, press, loaded, closed } = await mount($, on, 130, {
    [a]: fixture('同名', '苹果 private-value'), [b]: fixture('同名', '橘子'), [current]: fixture('当前', '忽略'),
  })
  expect(await has(/110 tokens/)).toBe(true)
  expect(await has(/private-value|忽略/)).toBe(false)
  expect(await has(/masked/)).toBe(true)
  await press(`resume:${a}`)
  expect(await has(/未切换/)).toBe(true)
  expect(closed).toEqual([])
  await press('next')
  await press('page:1')
  expect(await has(/Claude.*橘子/)).toBe(true)
  await press('page:2')
  expect(await has(/Read ×1/)).toBe(true)
  expect(await has(/src\/test.ts/)).toBe(true)
  await ui.input({ key: 'query', kind: 'change', text: '橘子' })
  expect(await ui.find({ in: 'sessions', key: `pick:${a}` })).toBeUndefined()
  await press(`resume:${b}`)
  expect(loaded).toEqual([a, b])
  expect(closed).toEqual([])
  await press('close')
  expect(closed).toEqual([id])
  await ui.unmount()
})

test('窄窗点进当前会话，返回列表不丢筛选和选择', async ($, on) => {
  const { ui, has, press, click } = await mount($, on, 72, { [a]: fixture('一', '苹果'), [b]: fixture('二', '橘子') })
  expect(await has(/最后提问/)).toBe(false)
  await ui.input({ key: 'query', text: '橘子', kind: 'change' })
  await click(0)
  expect(await has(/最后提问/)).toBe(true)
  await press('toggle')
  expect(await ui.find({ in: 'sessions', key: `pick:${b}` })).toBeDefined()
  expect(await ui.find({ in: 'sessions', key: `pick:${a}` })).toBeUndefined()
  await ui.unmount()
})

const noisy = fixture('长会话', '中间提问') + JSON.stringify({ type: 'progress', data: 'x'.repeat(110000) }) + '\n' +
  '{"type":"last-prompt","lastPrompt":"中间提问"}\n{"type":"assistant","message":{"content":"最新回复"}}\n'

test('仅尾段有摘要但无问答时，进入对话自动找回原始轮次', async ($, on) => {
  const clock = mock.clock(on)
  const { ui, press, has } = await mount($, on, 130, { [a]: noisy })
  await press('page:1')
  await clock.advance(500)
  expect((await ui.findAll({ type: 'Text' })).map(t => t.text).join(' ')).toContain('Claude 最新回复')
  expect(await has(/暂无问答/)).toBe(false)
  await ui.unmount()
})

test('快速切换只补读最后停留的会话，关闭即取消未开始的读取', async ($, on) => {
  const clock = mock.clock(on)
  const { ui, reads, press, has } = await mount($, on, 130, { [a]: noisy, [b]: noisy.replace('中间提问', '第二条') })
  await press('page:1')
  await clock.advance(100)
  await press('next')
  await clock.advance(100)
  expect(reads.length).toBe(4)
  await clock.advance(200)
  expect({ afterSwitch: reads.length }).toEqual({ afterSwitch: 5 })
  expect(await has(/你.*第二条/)).toBe(true)
  await press('prev')
  await press('close')
  await clock.advance(500)
  expect(reads.length).toBe(5)
  await ui.unmount()
})

test('自动补读失败保留最近片段，并能手动重试', async ($, on) => {
  const clock = mock.clock(on)
  const { ui, press, has, contents } = await mount($, on, 130, { [a]: noisy })
  await press('page:1')
  contents.clear()
  await clock.advance(500)
  expect(await has(/扫描失败/)).toBe(true)
  expect(await has(/最近回复.*最新回复/)).toBe(true)
  contents.set(`/test/${a}.jsonl`, new TextEncoder().encode(noisy))
  await press('scan')
  expect(await has(/你.*中间提问/)).toBe(true)
  expect(await has(/扫描失败/)).toBe(false)
  await ui.unmount()
})

test('打开列表后追加消息，扫描按新快照展示最新轮次', async ($, on) => {
  const { ui, press, has, contents } = await mount($, on, 130, { [b]: noisy })
  contents.set(`/test/${b}.jsonl`, new TextEncoder().encode(noisy + fixture('长会话', '刚追加')))
  await press('scan')
  await press('page:1')
  expect((await ui.findAll({ type: 'Text' })).map(t => t.text).join(' ')).toContain('Claude 回答 刚追加')
  expect(await has(/CHANGED/)).toBe(false)
  await ui.unmount()
})

test('点击后鼠标停在旧行，方向键和快捷键移动时仅选中项有竖线与箭头', async ($, on) => {
  const { ui, press, click, loaded } = await mount($, on, 130, { [a]: fixture('甲', '苹果'), [b]: fixture('乙', '橘子') })
  const selected = async (title: string, target: string) => {
    const cells = await ui.findAll({ in: 'sessions', type: 'Text', text: /^┃❯/ })
    expect(cells.map(t => t.text)).toEqual([`┃❯ ${title}`])
    const card = await ui.find({ in: 'sessions', key: `pick:${target}` })
    expect(card?.text.split('┃').length).toBe(4)
    expect(await ui.find({ key: `resume:${target}` })).toBeDefined()
  }
  await click(1)
  await selected('乙', b)
  await ui.pointer({ in: 'sessions', type: 'move', x: 3, y: 4 })
  await press('prev')
  await selected('甲', a)
  await ui.key({ in: 'sessions', key: 'down' })
  await selected('乙', b)
  await ui.key({ in: 'sessions', key: 'r' })
  expect(loaded).toEqual([b])
  await ui.unmount()
})

test('双栏按指针分流滚动，长回复按可用行数分页，不转交外层面板', async ($, on) => {
  const data = Array.from({ length: 12 }, (_, i) => fixture('甲', `问题${i} ` + '内容'.repeat(150))).join('')
  const { ui, press, has } = await mount($, on, 130, { [a]: data, [b]: fixture('乙', '另一个') })
  await press('page:1')
  const wheel = (column: number, by: number) => $.ui.scroll({ component: 'Pane', requestId: id, origin: { kind: 'person' },
    offset: 0, bodyRows: 30, contentRows: 30, by, pointer: { column, row: 12 } })
  expect(await has(/1–3 \/ 12/)).toBe(true)
  await wheel(100, 1)
  expect(await has(/2–4 \/ 12/)).toBe(true)
  await wheel(100, 100)
  expect(await has(/10–12 \/ 12/)).toBe(true)
  await wheel(100, -100)
  expect(await has(/1–3 \/ 12/)).toBe(true)
  await wheel(5, 1)
  expect(await ui.find({ key: `resume:${b}` })).toBeDefined()
  await wheel(100, 1)
  expect(await ui.find({ key: `resume:${b}` })).toBeDefined()
  await ui.unmount()
})

test('帮助可从列表打开，返回后保留选择、对话页码与搜索词', async ($, on) => {
  const { ui, press, has } = await mount($, on, 130, { [a]: fixture('甲', '苹果'), [b]: fixture('乙', '橘子').repeat(9) })
  await ui.input({ key: 'query', text: '橘子', kind: 'change' })
  await press('page:1')
  await press('older')
  await ui.key({ in: 'sessions', key: '?' })
  expect(await has(/快捷键/)).toBe(true)
  expect(await ui.find({ key: `resume:${b}` })).toBeUndefined()
  await press('help')
  expect(await has(/4–6 \/ 9/)).toBe(true)
  expect((await ui.find({ key: 'query' }))?.props.value).toBe('橘子')
  expect(await ui.find({ key: `resume:${b}` })).toBeDefined()
  await ui.unmount()
})

test('窄窗底部保留加载行，整页导航按可见会话数移动，预览滚动不切换会话', async ($, on) => {
  const data = Object.fromEntries(Array.from({ length: 26 }, (_, i) => [
    `${String(i).padStart(8, '0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`, fixture(`会话${i}`, '提问').repeat(5),
  ]))
  const { ui, has, click } = await mount($, on, 72, data)
  expect((await ui.find({ key: 'sessions' }))?.props.height).toBe(24)
  expect(await ui.find({ key: 'more' })).toBeDefined()
  await ui.key({ in: 'sessions', key: 'pagedown' })
  expect(await has(/9 \/ 24/)).toBe(true)
  await ui.key({ in: 'sessions', key: 'pageup' })
  expect(await has(/1 \/ 24/)).toBe(true)
  await click(0)
  await ui.press({ key: 'page:1' })
  await $.ui.scroll({ component: 'Pane', requestId: id, origin: { kind: 'person' }, offset: 0, bodyRows: 30,
    contentRows: 30, by: 1, pointer: { column: 5, row: 10 } })
  expect(await has(/2–4 \/ 5/)).toBe(true)
  expect(await has(/^会话0$/)).toBe(true)
  await ui.unmount()
})

test('恢复操作以独立高亮色和快捷键显示', async ($, on) => {
  const { ui } = await mount($, on, 130, { [a]: fixture('甲', '苹果') })
  const label = await ui.find({ type: 'Text', text: /恢复会话/ })
  expect(label?.props.backgroundColor).toBeDefined()
  expect((await ui.find({ key: `resume:${a}` }))?.props.hotkey).toBe('r')
  await ui.unmount()
})

test('大文件先读首尾，手动扫描跨 UTF-8 分块后再展示中间问答', async ($, on) => {
  const prefix = fixture('大文件', '开头')
  const fill = (n: number) => JSON.stringify({ filler: 'a'.repeat(n) }) + '\n'
  const line = '{"type":"user","message":{"content":"'
  const pad = 524287 - new TextEncoder().encode(prefix + fill(0) + line).length
  const text = prefix + fill(pad) + line + '跨块提问"}}\n' + fill(100000) + fixture('大文件', '末尾')
  const { ui, has, press, reads } = await mount($, on, 130, { [b]: text })
  expect(reads).toEqual([16384, 81921])
  expect(await has(/仅尾段/)).toBe(true)
  expect(await has(/跨块提问/)).toBe(false)
  await press('scan')
  await press('page:1')
  expect((await ui.findAll({ type: 'Text' })).map(t => t.text).join(' ')).toContain('跨块提问')
  expect(await has(/仅尾段/)).toBe(false)
  await ui.unmount()
})
