import { expect, test } from 'claude-code/testing'
import { blocks, planEdit, capture } from './draft'

const log = '[Pasted text #1 +128 lines]'
const box = (text: string) => ({ text, cursor: text.length })
const edit = (text: string, inputText: string) => ({ ...box(text), origin: { kind: 'composer' as const }, start: text.length, end: text.length, inputText })

test('mixed labels stay in draft order, with UTF-16 offsets and no invented ids', () => {
  expect(blocks(`😀${log}[Image #3][Pasted text #2][Image #3]`).map(b => [b.kind,b.id,b.start])).toEqual([
    ['text',1,2],['image',3,2+log.length],['text',2,12+log.length],['image',3,28+log.length]])
  expect(blocks('[Image #oops]')).toEqual([])
})
test('one selection replaces the entire draft including newlines, without splitting IME input', () => {
  const before = box('你好\n👩‍💻')
  expect(planEdit(before, edit(before.text, '新内容'))).toEqual({start: 0, end: before.text.length})
  expect(planEdit(before, {...edit(before.text, ''),start: 0,end: 0})).toBeUndefined()
  expect(planEdit(before, {...edit(before.text, ''),start: 2})).toEqual({start: 0, end: before.text.length})
  expect(planEdit(before, edit('other','x'))).toBeUndefined()
  expect(planEdit(before, {...edit(before.text,'x'),cursor: 0})).toBeUndefined()
})
test('native splices include whole chips and reject injected chip text', () => {
  for (const text of ['x[Image #2]',log,'[Pasted text #42 +1 line]']) {
    expect(planEdit(box(text),edit(text,'x'))).toEqual({start:0,end:text.length})
    expect(planEdit(box(text),edit(text,'[Image #9]'))).toBeUndefined()
  }
})
test('only an exact, isolated collapse can own the original; never infer it by line count', () => {
  const raw = 'A\n'.repeat(129)
  expect(capture('left','right',raw,`left${log}right`)).toEqual({ label: log, raw })
  for (const changed of [`other${log}right`, `left${log}${log}right`, 'left[Image #1]right',`left${log}right!`]) {
    expect(capture('left','right',raw,changed)).toBeUndefined()
  }
  expect(capture(log,'',raw,log+log)).toBeUndefined()
  expect(capture('','',log,log)).toBeUndefined()
})
