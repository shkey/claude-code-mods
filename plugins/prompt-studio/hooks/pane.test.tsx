import {expect, mock, test} from 'claude-code/testing'
import type {Engine} from 'claude-code/testing'
import type {On} from 'claude-code'

const id = 'prompt-studio'
const noImages = {options:{imagePreview:false}}
async function setup ($: Engine, on: On, text: string, legacy = false) {
  mock.env(on, legacy ? {PROMPT_STUDIO_PREVIEW:'2',PROMPT_STUDIO_EXCERPT:'1',PROMPT_STUDIO_EDIT:'block'} : {})
  const box = {text, writes:[] as string[], closed:0, copied:'', clipboard:true, beforeTransfer: undefined as (() => void) | undefined}
  on('command.register', (_,e) => ({value:{command:e.name}}))
  on('session.start',(_,e) => ({cwd:e.cwd}))
  on('prompt.read',() => ({value:{text:box.text,cursor:box.text.length}}))
  on('prompt.fill',(_,e) => {
    box.beforeTransfer?.()
    box.text = e.text; box.writes.push(e.text)
    return {isFilled:true, text:box.text, cursor:box.text.length}
  })
  const host = { placed:false, shown:false, opens:0, retitleOnly:false }
  on('ui.panes',() => ({value:host.placed ? [{id,title:id,isPlaced:true,isShown:host.shown,isFocused:false}] : []}))
  on('ui.open',() => {
    host.opens++
    if (!host.placed || !host.retitleOnly) host.shown = true
    host.placed = true
    return {value:{isPlaced:true}}
  })
  on('ui.close',() => { host.placed = host.shown = false; box.closed++; return {value:undefined} })
  on('ui.toast',() => ({value:undefined}))
  on('ui.copy',(_,e) => {
    box.beforeTransfer?.()
    if (!box.clipboard) return {value:{isCopied:false,reason:'no-clipboard'}}
    box.copied = e.text
    return {value:{isCopied:true}}
  })
  on('ui.render',{component:'AbovePrompt'},($,e) => {
    const {Box} = $.ui.resolve(e)
    return <Box key="original" />
  })
  await $.session.start({cwd:'/mock',surface:'terminal',isInteractive:true})
  const mount = () => $.ui.mount({plugin:id,component:'Pane',requestId:id,surface:'terminal',
    props:{title:id,isFocused:true,placement:'full',bodyColumns:78,scroll:{offset:0,bodyRows:28},view:{}},viewport:{columns:80,rows:30}})
  const panel = async () => {
    await $.command.run({command:'studio',args:'',origin:{kind:'composer'},presentation:{isFullscreen:true,columns:80}})
    return mount()
  }
  const band = (columns:number,hasSurvey=false) => $.ui.mount({plugin:id,component:'AbovePrompt',surface:'terminal',
    props:{hasSurvey,isCollapsed:false,isWorking:false,maxRows:6,bodyColumns:columns,scroll:{offset:0,bodyRows:6},view:{}}})
  return {box,panel,band,host,mount}
}

const first = '[Pasted text #1 +7 lines]'
const raw = Array.from({length:8},(_,i) => `QA-TEST-LINE-${i}`).join('\n')
test('遗留增强环境不能开启草稿导出或编辑交接',noImages,async ($,on) => {
  let calls = 0
  on('process.run',() => {
    calls++
    return {value:{exitCode:0,stdout:JSON.stringify({full:raw,sizes:[raw.length]}),stderr:'',isStdoutTruncated:false,isStderrTruncated:false}}
  })
  const {box,band,mount} = await setup($,on,first,true)
  await (await band(80)).press({key:'paste:0'})
  const ui = await mount()
  expect(calls).toBe(0)
  expect(await ui.find({type:'Text',text:/Ctrl\+G/})).toBeDefined()
  expect(await ui.find({key:'edit-text'})).toBeUndefined()
  expect(await ui.find({key:'copy-text'})).toBeUndefined()
  expect(box.text).toBe(first); expect(box.writes).toEqual([])
})

test('没有原文时明确说明，面板已显示时按所点编号切换，不重复标签',noImages,async ($,on) => {
  const {band,mount,host,box} = await setup($,on,`${first}[Pasted text #2]`)
  const ribbon = await band(80)
  await ribbon.press({key:`paste:${first.length}`})
  const ui = await mount()
  expect(await ui.find({type:'Text',text:/Text #2/})).toBeDefined()
  expect(await ui.find({type:'Text',text:/Pasted text/})).toBeUndefined()
  expect(await ui.find({type:'Text',text:/Ctrl\+G/})).toBeDefined()
  await ribbon.press({key:'paste:0'})
  expect(await ui.find({type:'Text',text:/Text #1/})).toBeDefined()
  expect(host.opens).toBe(1)
  expect(await ui.find({key:'copy-text'})).toBeUndefined()
  expect(box.writes).toEqual([])
})

test('三块紧邻时导航独立切换，未知正文不冒充预览',noImages,async ($,on) => {
  const labels = [first,first.replace('#1','#2'),first.replace('#1','#3')]
  const draft = labels.join('')
  const {box,band,mount} = await setup($,on,draft)
  const ribbon = await band(80)
  await ribbon.press({key:`paste:${first.length}`})
  const ui = await mount()
  expect(await ui.find({type:'Text',text:/Text #2/})).toBeDefined()
  await ui.press({key:'next-text'})
  expect(await ui.find({type:'Text',text:/Text #3/})).toBeDefined()
  await ribbon.press({key:'paste:0'})
  expect(await ui.find({type:'Text',text:/Text #1/})).toBeDefined()
  await ui.press({key:'prev-text'})
  expect(await ui.find({type:'Text',text:/Text #3/})).toBeDefined()
  expect(await ui.find({key:'copy-text'})).toBeUndefined()
  expect(box.text).toBe(draft); expect(box.writes).toEqual([])
})

test('PDF、文件与文档引用按位置切换但不假装有内容',noImages,async ($,on) => {
  const {box,band,mount} = await setup($,on,first+'[PDF #2][File #3][Document #4]')
  await (await band(110)).press({key:'paste:0'})
  const ui = await mount()
  for (const type of ['PDF','File','Document']) {
    await ui.press({key:'next-text'})
    expect(await ui.find({type:'Text',text:new RegExp(type+' #')})).toBeDefined()
    expect(await ui.find({key:'edit-text'})).toBeUndefined()
    expect(await ui.find({key:'copy-text'})).toBeUndefined()
  }
  expect(box.writes).toEqual([])
})

test('未获正文时悬停仅显示提示，停靠及内联面板都不启动进程',noImages,async ($,on) => {
  let calls = 0
  on('process.run',() => {
    calls++
    return {value:{exitCode:0,stdout:raw,stderr:'',isStdoutTruncated:false,isStderrTruncated:false}}
  })
  on('ui.render',{component:'BesidePrompt'},($,e) => $.ui.resolve(e).Box({key:'empty'}))
  const {box,band,host,mount} = await setup($,on,first+first.replace('#1','#2'),true)
  const ui = await band(80)
  const card = await $.ui.mount({plugin:id,component:'BesidePrompt',surface:'terminal',props:{maxColumns:12,floatRows:12,floatColumns:80,isWorking:false,view:{}}})
  const over = (key:string,isOver=true) => ui.post({isOver},{in:key})
  await over('peek:0:1')
  expect(await ui.find({type:'Text',text:/Text #1 · Folded by Claude Code/})).toBeDefined()
  expect(host.opens).toBe(0)
  await ui.press({key:'paste:0'})
  const pane = await mount()
  const props = {title:id,isFocused:false,placement:'dock' as const,bodyColumns:40,scroll:{offset:0,bodyRows:20},view:{}}
  await pane.redraw(props)
  await over('peek:25:2'); await over('peek:0:1',false)
  expect(await ui.find({type:'Text',text:/Text #2 · Folded by Claude Code/})).toBeDefined()
  expect(await card.find({key:'peek-card'})).toBeUndefined()
  await pane.redraw({...props,placement:'inline'})
  expect(await card.find({type:'Text',text:/Text #2 · Folded by Claude Code/})).toBeDefined()
  expect(await ui.find({key:'text-peek'})).toBeUndefined()
  await over('peek:25:2',false)
  expect(await card.find({key:'peek-card'})).toBeUndefined()
  expect(calls).toBe(0); expect(host.opens).toBe(1); expect(box.writes).toEqual([])
})

test('面板已消失但未收到关闭事件时，重新打开使用当前草稿',noImages,async ($,on) => {
  const {box,panel,host} = await setup($,on,'first')
  const ui = await panel()
  host.shown = host.placed = false
  box.text = 'second'
  await $.command.run({command:'studio',args:'',origin:{kind:'composer'},presentation:{isFullscreen:true,columns:80}})
  expect(host.shown).toBe(true)
  expect(host.opens).toBe(2)
  await ui.press({key:'copy'})
  expect(box.copied).toBe('second')
  expect(box.writes).toEqual([])
})

test('后台标签仅被改名时恢复可见，并保留未保存编辑和查找条件',noImages,async ($,on) => {
  const {box,panel,host} = await setup($,on,'base')
  const ui = await panel()
  await ui.input({key:'draft',kind:'change',text:'unsaved'})
  await ui.input({key:'find',kind:'change',text:'saved'})
  await ui.input({key:'replace',kind:'change',text:'edited'})
  host.shown = false; host.retitleOnly = true
  await $.command.run({command:'studio',args:'',origin:{kind:'composer'},presentation:{isFullscreen:true,columns:80}})
  expect(host.shown).toBe(true)
  await ui.press({key:'replaceAll'})
  await ui.press({key:'copy'})
  expect(box.copied).toBe('unedited')
  expect(box.writes).toEqual([])
})

test('multiline editor keeps literal replacement in a local buffer and only copies on request',noImages,async ($,on) => {
  const {box,panel} = await setup($,on,'old')
  const ui = await panel()
  await ui.input({key:'draft',kind:'change',text:'a\na\n'})
  await ui.input({key:'find',kind:'change',text:'a'})
  await ui.input({key:'replace',kind:'change',text:'$1 中文'})
  await ui.press({key:'replaceAll'})
  expect(box.writes).toEqual([])
  await ui.press({key:'copy'})
  expect(box.copied).toBe('$1 中文\n$1 中文\n')
  expect(box.text).toBe('old'); expect(box.writes).toEqual([]); expect(box.closed).toBe(0)
})
test('面板确认时不覆盖在读取之后才插入的原生附件',noImages,async ($,on) => {
  const {box,panel} = await setup($,on,'original')
  const ui = await panel()
  // 模拟宿主调度无条件 fill 前已收到绕过编辑钩子的图片粘贴。
  box.beforeTransfer = () => { box.text = 'original[Image #4]' }
  await ui.input({key:'draft',text:'new'})
  expect(box.text).toBe('original[Image #4]')
  expect(box.copied).toBe('new')
  expect(box.writes).toEqual([])
})

test('关闭终端面板不写草稿也不自动复制',noImages,async ($,on) => {
  const {box,panel} = await setup($,on,'old')
  const ui = await panel()
  await ui.input({key:'draft',kind:'change',text:'unsaved'})
  await ui.press({key:'cancel'})
  expect(box.closed).toBe(1); expect(box.copied).toBe('')
  expect(box.text).toBe('old'); expect(box.writes).toEqual([])
})

test('剪贴板拒绝复制时保留编辑缓冲，直到用户明确复制',noImages,async ($,on) => {
  const {box,panel} = await setup($,on,'')
  const ui = await panel()
  box.clipboard = false
  await ui.input({key:'draft',text:'refused'})
  expect(box.closed).toBe(0)
  expect(await ui.find({type:'Text',text:/Copy failed.*edits kept here/})).toBeDefined()
  box.clipboard = true
  await ui.press({key:'copy'})
  expect(box.copied).toBe('refused'); expect(box.text).toBe('')
  expect(box.writes).toEqual([])
})
test('unknown native attachments are never copied, overwritten or presented as their own contents',noImages,async ($,on) => {
  const {box,panel} = await setup($,on,'[Image #1][Pasted text #2 +33 lines]')
  const ui = await panel()
  expect(await ui.find({key:'save'})).toBeUndefined()
  expect(await ui.find({key:'copy'})).toBeUndefined()
  expect(await ui.find({type:'Text',text:/Ctrl\+G/})).toBeDefined()
  expect(await ui.find({key:'open-0'})).toBeUndefined()
  await ui.press({key:'cancel'}); expect(box.writes).toEqual([])
})
test('narrow ribbon pages through paste chips, survey takes priority',noImages,async ($,on) => {
  const {band,box} = await setup($,on,'[Pasted text #1][Pasted text #2]')
  const ui = await band(34)
  expect(await ui.find({key:'paste:0'})).toBeDefined()
  await ui.press({key:'more'})
  expect(await ui.find({key:'paste:16'})).toBeDefined()
  const survey = await band(80,true)
  expect(await survey.find({key:'edit'})).toBeUndefined(); expect(box.writes).toEqual([])
})
