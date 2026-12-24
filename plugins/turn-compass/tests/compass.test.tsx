import { test, expect, mock } from 'claude-code/testing'
import type { On } from 'claude-code'
import { demo, excerpt, parseCard } from '../hooks/core'

const start = { cwd: '/repo', isInteractive: true, surface: 'terminal' } as const
const ask = { turnId: 'one', text: '导出功能进度？' }
const answer = { turnId: 'one', answer: '单测通过', isAborted: false, durationMs: 900, reason: 'answer' } as const
const action = (args: string) => ({ command: 'compass', args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } } as const)
const band = (bodyColumns = 120, hasSurvey = false) => ({
  plugin: 'turn-compass', component: 'AbovePrompt', surface: 'terminal', viewport: { columns: bodyColumns + 5, rows: 40 },
  props: { hasSurvey, isCollapsed: false, isWorking: false, maxRows: 15, bodyColumns, scroll: { offset: 0, bodyRows: 15 }, view: {} },
} as const)

function world(on: On) {
  const clock = mock.clock(on)
  const calls: { model: string; prompt: string; maxTokens?: number; timeoutMs?: number }[] = []
  const filled: string[] = []
  const box = { draft: '', response: JSON.stringify(demo), accept: true }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.model', () => ({ value: 'current' }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('model.complete', async (_, e) => {
    if (e.model === 'slow') await clock.sleep(1000)
    calls.push({ model: e.model, prompt: e.prompt, maxTokens: e.maxTokens, timeoutMs: e.timeoutMs })
    return { value: { isAnswered: true, text: box.response, usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })
  on('prompt.read', () => ({ value: { text: box.draft, cursor: box.draft.length } }))
  on('prompt.fill', (_, e) => {
    if (box.accept) filled.push(e.text)
    return { isFilled: box.accept, text: e.text, cursor: e.text.length }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box />
  })
  return { clock, calls, filled, box }
}

test('默认不开模型；演示、窄窗翻页、保护草稿、拒绝填入后可重试', async ($, on) => {
  const { clock, calls, filled, box } = world(on)
  await $.session.start(start)
  await $.turn.start(ask)
  await $.turn.complete(answer)
  await clock.advance(500)
  await $.command.run(action('demo'))
  const ui = await $.ui.mount(band(48))
  await ui.press({ key: 'more' })
  box.draft = '1'
  await ui.press({ key: 'pick-1' })
  box.draft = ''
  box.accept = false
  await ui.press({ key: 'pick-1' })
  expect(filled).toEqual([])
  box.accept = true
  await ui.press({ key: 'pick-1' })
  expect(filled).toEqual([demo.choices[1]])
  expect(calls.length).toBe(0)
})

test('一次完成只发一个请求，独立模型和数量生效，不改写主回答', async ($, on) => {
  const { clock, calls } = world(on)
  await $.session.start(start)
  for (const arg of ['model test-model', 'count 2', 'on']) await $.command.run(action(arg))
  await $.turn.start(ask)
  expect((await $.turn.complete(answer)).text).toBe(answer.answer)
  await $.turn.complete(answer)
  expect(calls.length).toBe(0)
  await clock.advance(500)
  expect(calls.length).toBe(1)
  expect(calls[0]!.model).toBe('test-model')
  expect(JSON.parse(calls[0]!.prompt).question).toBe(ask.text)
  const ui = await $.ui.mount(band())
  expect(await ui.find({ type: 'Text', text: /大文件/ }) !== undefined).toBe(true)
  expect(await ui.find({ key: 'pick-2' })).toBe(undefined)
  await ui.press({ key: 'dismiss' })
  await $.turn.start({ ...ask, turnId: 'two' })
  await $.turn.complete({ ...answer, turnId: 'two' })
  await clock.advance(500)
  expect(JSON.parse(calls[1]!.prompt).previous).toBe(demo.recap)
})

test('子代理不触发，错误和中断不触发，快速连续提问及关闭取消排队任务', async ($, on) => {
  const { clock, calls } = world(on)
  await $.session.start(start)
  await $.command.run(action('on'))
  await $.turn.start({ ...ask, agentId: 'x' })
  await $.turn.complete({ ...answer, agentId: 'x' })
  await clock.advance(500)
  for (const reason of ['aborted', 'error'] as const) {
    await $.turn.start(ask)
    await $.turn.complete({ ...answer, reason })
    await clock.advance(500)
  }
  await $.turn.start(ask)
  await $.turn.complete(answer)
  await $.turn.start({ ...ask, turnId: 'two' })
  await clock.advance(500)
  await $.turn.complete({ ...answer, turnId: 'two' })
  await $.command.run(action('off'))
  await clock.advance(500)
  expect(calls).toEqual([])
})

test('模型格式错误可见，问卷优先，下一轮移除旧提示', async ($, on) => {
  const { clock, calls, box } = world(on)
  box.response = 'not-json'
  await $.session.start(start)
  await $.command.run(action('on'))
  await $.turn.start(ask)
  await $.turn.complete(answer)
  await clock.advance(500)
  expect(calls.map(call => call.model)).toEqual(['claude-haiku-5-5'])
  const survey = await $.ui.mount(band(100, true))
  expect(await survey.find({ type: 'Text', text: /格式无效/ })).toBe(undefined)
  await survey.unmount()
  const ui = await $.ui.mount(band())
  expect(await ui.find({ type: 'Text', text: /格式无效/ }) !== undefined).toBe(true)
  await $.turn.start(ask)
  expect(await ui.find({ type: 'Text', text: /格式无效/ })).toBe(undefined)
})

test('新会话启动后丢弃旧请求，下一轮不带旧回顾', async ($, on) => {
  const { clock, calls } = world(on)
  await $.session.start(start)
  await $.command.run(action('model slow'))
  await $.command.run(action('on'))
  await $.turn.start(ask)
  await $.turn.complete(answer)
  await clock.advance(300)
  await $.session.start(start)
  await clock.advance(1500)
  const ui = await $.ui.mount(band())
  expect(await ui.find({ key: 'pick-0' })).toBe(undefined)
  await $.turn.start(ask)
  await $.turn.complete(answer)
  await clock.advance(1500)
  expect(calls.length).toBe(2)
  expect(JSON.parse(calls[1]!.prompt).previous).toBe('')
})

test('候选无快捷键；展开查看原文不填入，不额外调用模型', async ($, on) => {
  const { calls, filled } = world(on)
  await $.session.start(start)
  await $.command.run(action('demo'))
  const ui = await $.ui.mount(band(83))
  for (const i of [0, 1, 2]) {
    const button = await ui.find({ key: 'pick-' + i })
    expect(button).toBeDefined()
    expect(button?.props.hotkey).toBe(undefined)
  }
  await ui.press({ key: 'expand' })
  expect(await ui.find({ type: 'Text', text: /大文件导出时的内存/ })).toBeDefined()
  expect(filled.length + calls.length).toBe(0)
})

test('按需模式先点再生成，切换开关不重置调用上限', async ($, on) => {
  const { clock, calls } = world(on)
  await $.session.start(start)
  await $.command.run(action('limit 1'))
  await $.command.run(action('manual'))
  await $.turn.start(ask)
  await $.turn.complete(answer)
  await clock.advance(500)
  expect(calls.length).toBe(0)
  const ui = await $.ui.mount(band())
  await ui.press({ key: 'generate' })
  await clock.advance(500)
  expect(calls.length).toBe(1)
  await $.command.run(action('off'))
  await $.command.run(action('on'))
  await $.turn.start(ask)
  await $.turn.complete(answer)
  await clock.advance(500)
  expect(calls.length).toBe(1)
  expect((await $.command.run(action('stats'))).text).toContain('1/1')
})

test('自动模式在已有草稿和寒暄时不请求，保留有效的短答复', async ($, on) => {
  const { clock, calls, box } = world(on)
  await $.session.start(start)
  await $.command.run(action('on'))
  for (const [draft, text] of [['abc', '更新完成'], ['', '好的。'], ['', '测试失败']] as const) {
    box.draft = draft
    await $.turn.start(ask)
    await $.turn.complete({ ...answer, answer: text })
    await clock.advance(500)
  }
  expect(calls.length).toBe(1)
})

test('长轮次只送首尾，默认三项输出上限和用量统计与请求一致', async ($, on) => {
  const { clock, calls } = world(on)
  await $.session.start(start)
  await $.command.run(action('on'))
  await $.turn.start({ ...ask, text: '问'.repeat(900) })
  await $.turn.complete({ ...answer, answer: '答'.repeat(2000) + '仍待确认' })
  await clock.advance(500)
  const r = calls[0]!
  expect(r.maxTokens).toBe(400)
  expect(r.timeoutMs).toBe(12000)
  const payload = JSON.parse(r.prompt)
  expect(payload.question.length).toBe(486)
  expect(payload.answer.length).toBe(1446)
  expect(payload.answer.endsWith('仍待确认')).toBe(true)
  expect((await $.command.run(action('stats'))).text).toContain('输入 1 · 输出 1')
})

test('长示例展开后逐条翻页，英文长句不会被截断或额外请求模型', async ($, on) => {
  const { calls, filled } = world(on)
  await $.session.start(start)
  await $.command.run(action('demo long'))
  const ui = await $.ui.mount(band(83))
  await ui.press({ key: 'expand' })
  expect(await ui.find({ key: 'pick-1' })).toBe(undefined)
  await ui.press({ key: 'more' })
  await ui.press({ key: 'pick-1' })
  expect(filled[0]!.endsWith('production data.')).toBe(true)
  expect(calls.length).toBe(0)
})

test('多行与长句保留完整原文，折叠时只显示单行，展开后可填入', async ($, on) => {
  const { clock, box, filled, calls } = world(on)
  const text = '检查导出步骤，'.repeat(26) + '\n只读，不发布。'
  box.response = JSON.stringify({ recap: '已完成测试。\r\n仍需验收。', choices: [text] })
  await $.session.start(start)
  await $.command.run(action('on'))
  await $.turn.start(ask)
  await $.turn.complete(answer)
  await clock.advance(500)
  const ui = await $.ui.mount(band(48))
  expect(await ui.find({ key: 'pick-0' })).toBeDefined()
  expect((await ui.findAll({ type: 'Text' })).some(t => t.text.includes('\n'))).toBe(false)
  await ui.press({ key: 'expand' })
  expect((await ui.findAll({ type: 'Text' })).some(t => t.text.includes('只读，不发布。'))).toBe(true)
  await ui.press({ key: 'pick-0' })
  expect(filled).toEqual([text])
  expect(calls.length).toBe(1)
})

test('语言按最近用户文字判定，短答保留线索；显式语言和主模型只在指定时生效', async ($, on) => {
  const { clock, calls } = world(on)
  await $.session.start(start)
  await $.command.run(action('on'))
  for (const text of ['日本語で確認してください。```js\nconsole.log(123)\n```', '1']) {
    await $.turn.start({ ...ask, text })
    await $.turn.complete(answer)
    await clock.advance(500)
  }
  const data = JSON.parse(calls[1]!.prompt)
  expect(data.languageHints).toEqual(['日本語で確認してください。'])
  await $.command.run(action('model session'))
  await $.command.run(action('lang pt-BR'))
  await $.turn.start(ask)
  await $.turn.complete(answer)
  await clock.advance(500)
  expect(calls[2]!.model).toBe('current')
  expect(JSON.parse(calls[2]!.prompt).language).toBe('pt-BR')
  expect(JSON.parse(calls[2]!.prompt).languageHints).toBe(undefined)
})

test('去重并拒绝各行的命令、隐藏控制符及孤立回车，限长时保留首尾', () => {
  const choices = ['/exit', '!foo', 'foo\n /exit', 'foo\rbar', 'foo\n !cmd', 'x' + String.fromCharCode(0x202e) + 'y', 'ok', 'ok', 'valid']
  const card = parseCard(JSON.stringify({ recap: 'done', choices }), 3)
  expect(card?.choices).toEqual(['ok', 'valid'])
  expect(excerpt('abc<system-reminder>meta</system-reminder>def', 4)).toBe('ab…[省略]…ef')
})
