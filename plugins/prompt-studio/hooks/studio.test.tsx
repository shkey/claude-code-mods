import { expect, test } from 'claude-code/testing'
import type { EngineInterface, Hook, On } from 'claude-code'
import { endImages, idsIn, openableImages, startImages } from './images'
import { reset, studio } from './studio'
import { blocks, planEdit, capture } from './draft'

const log = '[Pasted text #1 +128 lines]'
const box = (text: string) => ({ text, cursor: text.length })
const edit = (text: string, inputText: string) => ({ ...box(text), origin: { kind: 'composer' as const }, start: text.length, end: text.length, inputText })

test('mixed labels stay in draft order, with UTF-16 offsets and no invented ids', () => {
  expect(blocks(`😀${log}[Image #3][Pasted text #2][Image #3]`).map(b => [b.kind,b.id,b.start])).toEqual([
    ['text',1,2],['image',3,2+log.length],['text',2,12+log.length],['image',3,28+log.length]])
  expect(blocks('[Image #oops]')).toEqual([])
  const malformed = '[Image #01][Image #2 +3 lines][Image #9007199254740993]'
  expect(blocks(malformed)).toEqual([])
  expect(idsIn(malformed)).toEqual([])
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

test('F6 等待草稿期间切换会话，不会选中同文新草稿', async () => {
  reset()
  const hooks = new Map<string,unknown>()
  studio(((name:string,...args:unknown[]) => {
    if (!hooks.has(name)) hooks.set(name,args.at(-1))
  }) as On,{imagePreview:false})
  const key = hooks.get('ui.key') as Hook<'ui.key'>
  const editHook = hooks.get('prompt.edit') as Hook<'prompt.edit'>
  const draft = box('same')
  let paints = 0
  const engine = {ui:{invalidate:() => {}},prompt:{
    read:async () => { reset(); return draft },
    paint:async () => { paints++; return {...draft,isPainted:true} }
  }} as unknown as EngineInterface
  await key(engine,{key:'f6'} as Parameters<typeof key>[1],(async () => ({})) as unknown as Parameters<typeof key>[2])
  const next = async (e: ReturnType<typeof edit>) => box(e.text.slice(0,e.start)+e.inputText+e.text.slice(e.end))
  const result = await editHook(engine,edit('same','!'),next as unknown as Parameters<typeof editHook>[2])
  expect(result).toEqual(box('same!'))
  expect(paints).toBe(0)
})

test('晚到的宿主编辑不把上一会话的内容送入新面板', async () => {
  const hooks = new Map<string,unknown>()
  studio(((name:string, ...rest:unknown[]) => { hooks.set(name,rest.at(-1)) }) as On,{imagePreview:false})
  const editHook = hooks.get('prompt.edit') as Hook<'prompt.edit'>
  let draws = 0
  const engine = {ui:{invalidate:() => { draws++ }}} as unknown as EngineInterface
  const reply = box('[Pasted text #1]')
  const next = async () => { reset(); return reply }
  expect(await editHook(engine,edit('','旧文本\n另一行'),next as unknown as Parameters<typeof editHook>[2])).toEqual(reply)
  expect(draws).toBe(0)
})

test('宿主拒绝清理旧状态不会把下一次会话重绑也锁死', async () => {
  let id = 'qa-a', refuse = true
  const engine = {
    session:{id:async () => id,root:async () => '/qa'}, env:{get:async () => undefined}, prompt:{read:async () => box('')},
    state:{get:async () => ({version:0}),set:async () => {
      if (refuse) throw new Error('synthetic state failure')
      return {isSet:true,version:1}
    }},
    ui:{log:() => undefined,invalidate:() => undefined}
  } as unknown as EngineInterface
  endImages()
  await startImages(engine,false,{})
  expect(await openableImages(engine)).toBeUndefined()
  refuse = false
  await startImages(engine,false,{})
  expect((await openableImages(engine))?.size).toBe(0)
  id = 'qa-b'
  endImages()
  await startImages(engine,false,{})
  expect((await openableImages(engine))?.size).toBe(0)
  endImages()
})
