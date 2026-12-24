import { test, expect } from 'claude-code/testing'
import { summarize, candidates, matches } from '../hooks/core'

const row = (type: string, content: unknown, rest = {}) => JSON.stringify({ type, message: { content }, ...rest })
const prompt = row('user', '为什么失败？', { gitBranch: 'fix/pager', timestamp: '2026-01-02T00:00:00Z' })
const usage = { input_tokens: 2000, iterations: [{ input_tokens: 8, output_tokens: 2, cache_creation_input_tokens: 30, cache_read_input_tokens: 70 }] }

test('只在当前项目目录挑选其他普通会话文件，按最近修改排序', () => {
  const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const file = (id: string, mtimeMs: number, isLink = false) => ({ name: `${id}.jsonl`, size: 8, kind: 'file' as const, mtimeMs, isLink })
  expect(candidates([file(a, 1), file(b, 3), file('agent-1', 9), file('bad', 5)], '').map(x => x.id)).toEqual([b, a])
  expect(candidates([file(a, 1), file(b, 2, true)], a)).toEqual([])
})

test('过滤引擎消息、思考、子代理和工具结果；按最后一次模型请求计算上下文', () => {
  const s = summarize([prompt, row('user', '内部', { isMeta: true }), row('user', '<command-name>/help</command-name>'),
    row('assistant', '', { message: { model: 'alpha', usage: { input_tokens: 900 }, content: '检查中' } }),
    row('assistant', '', { message: { model: 'beta', usage, content: [{ type: 'thinking', thinking: '内部' },
      { type: 'tool_use', name: 'Edit', input: { file_path: '/tmp/main.ts', new_string: '内部' } }, { type: 'text', text: '修好了' }] } }),
    row('user', [{ type: 'tool_result', content: '内部' }]), row('user', '内部', { isSidechain: true }), '{bad',
    '{"type":"custom-title","customTitle":"分页"}', '{"type":"ai-title","aiTitle":"摘要"}'])
  expect(s.title).toBe('分页')
  expect(s.turns.length).toBe(1)
  expect(s.turns[0]?.reply).toBe('修好了')
  expect(s.context).toBe(110)
  expect(s.models).toEqual(['alpha', 'beta'])
  expect(s.tools).toEqual(['Edit'])
  expect(s.files).toEqual(['/tmp/main.ts'])
  expect(s.skipped).toBe(1)
  expect(JSON.stringify(s).includes('内部')).toBe(false)
  expect(matches('id', s, 'PAGER 失败')).toBe(true)
})

test('保留重复提问，压缩后未见用量不沿用旧窗口，未回复不串到上轮', () => {
  const s = summarize([prompt, row('assistant', '', { message: { content: '第一轮', usage } }),
    '{"type":"system","subtype":"compact_boundary"}', row('user', '摘要', { isCompactSummary: true }), prompt])
  expect(s.turns.length).toBe(2)
  expect(s.turns[1]?.reply).toBe('')
  expect(s.context).toBeUndefined()
  expect(s.compactions).toBe(1)
})
