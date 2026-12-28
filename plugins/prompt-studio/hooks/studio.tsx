import type { Elements, EngineInterface as Engine, EventOf, PromptBox, Register, RenderElement } from 'claude-code'
import { hasDesktop, hoverImage, inspectImage, openableImages, openImage, smallImage, trackEdit } from './images'
import { blocks, capture, LIMIT, opaque, plain, planEdit, titleOf } from './draft'
import type { Block } from './draft'

const ID = 'prompt-studio'
type Surface<C> = Extract<EventOf['ui.render'], { surface: 'terminal'; component: C }>
type Editor = { scrolled?: boolean; inline?: boolean; preview?: Block; image?: number; base: PromptBox; value: string; find: string; replacement: string; error: string; copying: boolean; copied?: string; version: number }
const help = 'Ctrl+G · Edit original text in your external editor'
function draw ($: Engine) { $.ui.invalidate('ui.render') }

// 只保留宿主在同一次 prompt.edit 事务里交付的原文，不持久化。
let options: Parameters<Register>[1] = {}
let images = true, pastes = true
const originals = new Map<string,string>()
let selected: PromptBox | undefined
let editor: Editor | undefined
let last = '', revision = 0, paintId = 0, lifecycle = 0
let hover: Block | undefined
let items: Block[] = []
let page = 0
const visible = (b: Block) => b.kind === 'image' ? images : b.kind === 'text' ? pastes : images || pastes

export function reset () {
  ++lifecycle; ++revision; ++paintId
  originals.clear()
  selected = editor = undefined
  hover = undefined
  items = []; last = ''; page = 0
}
export function observe ($: Engine, text: string) {
  if (last === text) return
  const before = !!editor || items.length > 0 || !!selected || (!!last && options.toolbar === true)
  ++revision; ++paintId
  selected = undefined; page = 0
  if (hover) void setHover($).catch(() => $.ui.log('Prompt Studio: hover cleanup failed',{to:'debug'}))
  last = text
  items = blocks(text).filter(visible)
  for (const label of originals.keys()) {
    if (items.filter(b => b.label === label).length !== 1) originals.delete(label)
  }
  if (before || items.length || (text && options.toolbar === true)) draw($)
}
function own ($: Engine, left: string, right: string, raw: string, result: string) {
  if (!pastes || last !== result) return
  const hit = capture(left,right,raw,result)
  if (!hit) return
  remember(hit.label,hit.raw); draw($)
}
function remember (label:string, raw:string) {
  if (originals.size >= 8 && !originals.has(label)) originals.delete(originals.keys().next().value!)
  originals.set(label,raw)
}
async function cancel ($: Engine) {
  const old = selected
  ++paintId; selected = undefined
  if (old) { await $.prompt.paint({text: old.text, decorations: []}); draw($) }
}
async function select ($: Engine) {
  // 首次读取也可能跨过编辑、取消或会话切换，不能只在绘制后检查。
  const request = ++paintId
  if (editor && await showing($)) { $.ui.toast('Esc closes the editor'); return }
  if (request !== paintId) return
  const box = await $.prompt.read()
  if (request !== paintId) return
  if (!box.text || box.text.length > LIMIT) { $.ui.toast(box.text ? help : 'Empty draft'); return }
  observe($,box.text)
  const token = ++paintId
  const p = await $.prompt.paint({ text: box.text, decorations: [{ start: 0, end: box.text.length, backgroundColor: 'suggestion', color: 'inverseText' }] })
  if (token !== paintId) return
  if (!p.isPainted || p.text !== box.text) { selected = undefined; $.ui.toast('Selection unavailable'); return }
  selected = {text:p.text,cursor:p.cursor}; draw($)
}
async function copy ($: Engine, text: string) {
  const result = await $.ui.copy({ text, surface: 'terminal' })
  $.ui.toast(result.isCopied ? 'Sent to clipboard' : `Copy failed: ${result.reason}`)
}
function expanded (text: string) {
  if (!opaque(text)) return text
  let result = '', offset = 0
  for (const b of blocks(text)) {
    const value = originals.get(b.label)
    if (b.kind !== 'text' || value === undefined) return
    result += text.slice(offset,b.start) + value
    offset = b.end
  }
  result += text.slice(offset)
  return plain(result) ? result : undefined
}
async function showing ($: Engine) {
  return (await $.ui.panes()).some(p => p.id === ID && p.isShown)
}
function needsCopy (b: Editor) {
  return plain(b.base.text) && b.value !== b.base.text && b.value !== b.copied
}
let opening = false
let reseating: Editor | undefined
async function open ($: Engine, preview?: Block) {
  if (opening || editor?.copying) return
  opening = true
  const token = lifecycle
  try {
    await cancel($)
    const previous = editor
    const existing = previous && (await $.ui.panes()).find(p => p.id === ID)
    const base = await $.prompt.read()
    if (lifecycle !== token || editor !== previous) return
    observe($,base.text)
    if (preview && !items.includes(preview)) {
      $.ui.toast('Draft changed · click the text again'); return
    }
    // 保留未复制的本地编辑，不把它写回宿主。
    const dirty = previous && needsCopy(previous)
    if (!previous || (!dirty && (previous.base.text !== base.text || previous.version !== revision))) {
      editor = {base, value: expanded(base.text) ?? '', find:'', replacement:'', error:'', copying:false, version:revision}
    }
    const current = editor
    if (!current) return
    if (preview && dirty) { $.ui.toast('Copy unsaved edits before previewing'); return }
    current.preview = preview
    if (existing?.isShown) {
      draw($)
      if (current.scrolled) await $.ui.scroll({in:ID,to:'start'})
      return
    }
    const args = { id: ID, title: 'Prompt Studio', placement:'full', focus:true, closeOnEscape:true, rows:28, columns:64, backgroundColor:'transparent' } as const
    let result = await $.ui.open(args)
    // 已放置的后台标签可能只改了标题。仅在未切回时重建自己的面板。
    if (existing?.isPlaced && result.isPlaced && !await showing($) && editor === current) {
      reseating = current
      try { await $.ui.close({id:ID}) } finally { reseating = undefined }
      if (editor !== current) return
      result = await $.ui.open(args)
    }
    if (!result.isPlaced) $.ui.toast(help)
    else if (existing && !await showing($)) $.ui.toast('Select the Prompt Studio tab to continue')
    else draw($)
  } finally { opening = false }
}
// The host cannot conditionally replace a draft. Leave the edit in the pane
// and copy it on request, so even a concurrent native paste survives intact.
async function copyEdits ($: Engine, b: Editor, value: string) {
  if (b !== editor || b.copying) return
  b.value = value
  if (!value) { b.error = 'Nothing to copy · draft unchanged'; draw($); return }
  b.copying = true
  try {
    const result = await $.ui.copy({text:value,surface:'terminal'})
    if (result.isCopied) b.copied = value
    b.error = !result.isCopied ? `Copy failed: ${result.reason} · edits kept here`
      : b.value === value ? 'Sent to clipboard · draft unchanged' : 'Earlier copy sent · newer edits kept here'
  } catch { b.error = 'Copy failed · edits kept here' }
  finally { b.copying = false; draw($) }
}
async function setHover ($: Engine, item?: Block) {
  const old = hover
  if (old === item) return
  hover = item
  if (item?.kind === 'image' || old?.kind === 'image') await hoverImage($,item?.kind === 'image' ? item.id : undefined)
  draw($)
}

async function hoverCard ($: Engine, e: Surface<'BesidePrompt'>, next: RenderElement) {
  const item = hover
  if (!item || selected || !items.includes(item) || e.props.floatRows < 4 || e.props.floatColumns < 18) return next
  if (item.kind === 'text' && !editor?.inline) return next
  const ui = $.ui.resolve(e)
  const { Box, Text } = ui
  const width = Math.min(76,e.props.floatColumns - 2)
  const rows = Math.min(10,e.props.floatRows - 3)
  const body = item.kind === 'image' ? await smallImage($,ui,item.id,width-2,rows) : textPeek(ui,item,width-2,rows+1)
  if (!body || item !== hover) return next
  return <Box flexDirection="row">{next}<Box width={0}><Box key="peek-card" position="absolute" anchor="above" right={1} width={width} borderStyle="round" flexDirection="column">
    {item.kind === 'image' && <Text bold color="claude" wrap="truncate-end">{titleOf(item)} · Click for full preview</Text>}{body}
  </Box></Box></Box>
}

// BesidePrompt is anchored at the terminal's right edge, which a dock may cover.
// Add these rows above the chips so the hovered chip stays on the bottom row.
function textPeek (ui: Elements['terminal'], item: Block, width: number, rows: number) {
  const {Box,Text} = ui
  const raw = originals.get(item.label)
  const lines = raw?.slice(0,2048).replace(/\r\n?/g,'\n').replace(/\t/g,'  ').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g,'').split('\n')
  const hint = 'Click for full preview'
  return <Box key="text-peek" flexDirection="column" width={width} backgroundColor="userMessageBackground">
    {lines && rows > 1 && <Text bold color="claude" wrap="truncate-end">{titleOf(item)} · {hint}</Text>}
    {lines ? lines.slice(0,Math.max(1,rows-1)).map((line,i) => <Text key={`peek-line:${i}`} wrap="truncate-end">{rows === 1 ? `${titleOf(item)} · ${line}` : line || ' '}</Text>)
      : <Text dimColor wrap="truncate-end">{titleOf(item)} · Folded by Claude Code</Text>}
  </Box>
}

async function pane ($: Engine, e: Surface<'Pane'>) {
  const { Box, Text, Button, Input } = $.ui.resolve(e)
  const b = editor
  if (!b) return <Text dimColor>Reopen Prompt Studio to refresh.</Text>
  b.scrolled = e.props.scroll.offset > 0
  const inline = e.props.placement === 'inline'
  if (b.inline !== inline) {
    b.inline = inline
    if (hover?.kind === 'text') draw($)
  }
  const compact = e.props.bodyColumns < 52
  const canOpen = images && b.base.text.includes('[Image #') ? await openableImages($) : undefined
  if (b !== editor) return <Text dimColor>Reopen Prompt Studio to refresh.</Text>
  const close = () => { if (b === editor) return $.ui.close({id:ID}) }
  const current = () => b === editor && b.version === revision
  const viewImage = (id:number) => { if (current()) return openImage($,id) }
  const refresh = () => <Button key="refresh" plain onPress={() => {
    if (b === editor && !needsCopy(b)) return open($)
  }}>Refresh</Button>
  const changed = () => <Box flexDirection="column">
    <Text color="warning">Draft changed · refresh to see the current draft</Text>
    <Box columnGap={1}>{refresh()}<Button key="cancel" plain onPress={close}>Close</Button></Box>
  </Box>
  if (!current() && !plain(b.base.text)) return changed()
  if (b.preview) {
    const item = b.preview
    const index = items.indexOf(item)
    const multiple = items.length > 1 && index >= 0
    // 标题宽度不随附件类型变化，连续点击箭头时不必左右挪动鼠标。
    const title = titleOf(item)
    const titleWidth = multiple ? items.reduce((w,i) => Math.max(w,titleOf(i).length),0) : 0
    const raw = item.kind !== 'text' ? undefined : originals.get(item.label)
    const move = (delta:number) => { if (current() && b.preview === item) return open($,items[(index+delta+items.length)%items.length]!) }
    const picture = item.kind === 'image' && await inspectImage($,$.ui.resolve(e),item.id,e.props.bodyColumns-2,e.props.scroll.bodyRows-3)
    if (b !== editor) return <Text dimColor>Reopen Prompt Studio to refresh.</Text>
    if (!current()) return changed()
    return <Box flexDirection="column">
      <Box columnGap={1} flexWrap="wrap">
        <Text color="claude" bold>{title.padEnd(titleWidth)}</Text>
        {multiple && <Button key="prev-text" plain onPress={() => move(-1)}>‹</Button>}
        {multiple && <Text dimColor>{`${index+1}/${items.length}`}</Text>}
        {multiple && <Button key="next-text" plain onPress={() => move(1)}>›</Button>}
        {item.kind === 'image' && canOpen?.has(item.id) && <Button key="open-image" plain onPress={() => viewImage(item.id)}>Open</Button>}
        {raw && <Button key="copy-text" plain onPress={() => { if (current() && b.preview === item) return copy($,raw) }}>Copy</Button>}
        <Button key="list" plain onPress={() => open($)}>All</Button>
        <Button key="cancel" plain onPress={close}>Close</Button>
      </Box>
      {picture || (item.kind !== 'text' ? <Text dimColor>Only a reference is available. No file contents exposed.</Text> : raw ? <Text>{raw}</Text> : <Box flexDirection="column">
        <Text>Claude Code kept this paste folded.</Text>
        <Text color="suggestion">Close → Ctrl+G to view or edit the full draft</Text>
      </Box>)}
    </Box>
  }
  const original = expanded(b.base.text)
  const editable = plain(b.base.text)
  const focused = e.props.isFocused
  const list = current() ? items : []
  const imageId = b.image ?? list.find(item => item.kind === 'image')?.id
  const preview = imageId !== undefined && await inspectImage($,$.ui.resolve(e),imageId,e.props.bodyColumns-2,e.props.scroll.bodyRows-9)
  if (b !== editor) return <Text dimColor>Reopen Prompt Studio to refresh.</Text>
  if (!current() && !editable) return changed()
  const replace = () => {
    if (!b.find || b.copying) return
    const parts = b.value.split(b.find)
    if (b.value.length + (parts.length-1)*(b.replacement.length-b.find.length) > LIMIT) b.error = 'Too long · use Ctrl+G'
    else { b.value = parts.join(b.replacement); b.error = `${parts.length-1} matches` }
    draw($)
  }
  return <Box flexDirection="column">
    <Text bold color="claude">{editable ? 'Edit draft' : 'Attachments'} · Prompt Studio</Text>
    {editable ? <Box flexDirection="column">
      <Text dimColor>{!focused ? 'Click the field first · Esc closes' : compact ? 'Enter: copy · Esc: close' : 'Enter copies · Ctrl+J newline · Esc closes · draft unchanged'}</Text>
      {!current() && <Box columnGap={1} flexWrap="wrap">
        <Text color="warning">{needsCopy(b) ? 'Draft changed · copy edits before refreshing' : 'Draft changed · editing a local copy'}</Text>
        {!needsCopy(b) && !b.copying && refresh()}
      </Box>}
      <Input key="draft" autoFocus rows={Math.max(2,Math.min(28,e.props.scroll.bodyRows-10))} value={b.value} submitLabel="Copy edits" onInput={v => {
        const dirty = needsCopy(b)
        b.value = v
        if (b.error || (!current() && dirty !== needsCopy(b))) { b.error = ''; draw($) }
      }} onSubmit={v => copyEdits($,b,v)} />
      <Input key="find" label="Find " value={b.find} submitLabel="Next" onInput={v => { b.find = v }} onSubmit={v => { b.find = v; void $.ui.focus({requestId:ID,key:'replace'}) }} />
      <Input key="replace" label="With " value={b.replacement} submitLabel="Replace all" onInput={v => { b.replacement = v }} onSubmit={v => { b.replacement = v; replace() }} />
      <Box columnGap={1}><Button key="copy" plain onPress={() => copyEdits($,b,b.value)}>Copy edits</Button><Button key="replaceAll" plain onPress={replace}>Replace all</Button></Box>
    </Box> : <Box flexDirection="column">
      <Text color="warning">{help}</Text>
      <Text dimColor>Close this pane first. Native attachments stay in the composer.</Text>
      {preview}
      {list.slice(0,100).map(item => <Box key={`row-${item.start}`} flexDirection="column">
        <Button key={`inspect-${item.start}`} plain onPress={() => open($,item)}>{titleOf(item)}</Button>
        {item.kind === 'image' ? <Box columnGap={1}>
          <Button key={`preview-${item.start}`} plain onPress={() => { b.image = item.id; draw($) }}>Preview</Button>
          {canOpen?.has(item.id) && <Button key={`open-${item.start}`} plain onPress={() => viewImage(item.id)}>Open image</Button>}
        </Box>
          : item.kind !== 'text' ? <Text dimColor>Reference only</Text>
          : originals.has(item.label) ? <Text dimColor wrap="truncate-end">{originals.get(item.label)!.slice(0,100).replace(/\s+/g,' ')}</Text>
          : <Text dimColor>Click the title to inspect</Text>}
      </Box>)}
      {list.length > 100 && <Text dimColor>Showing 100 of {list.length}</Text>}
    </Box>}
    <Box columnGap={1}>
      {!editable && original !== undefined && <Button key="copy" plain onPress={() => { if (current()) return copy($,original) }}>Copy</Button>}
      <Button key="cancel" plain onPress={close}>Close</Button>
    </Box>
    {b.error && <Text color="warning">{b.error}</Text>}
  </Box>
}
export function band ($: Engine, e: Surface<'AbovePrompt'>, below: RenderElement) {
  const { Box, Client, Text, Button } = $.ui.resolve(e)
  if (!items.length && !selected && !(last && options.toolbar === true)) return below
  const width = e.props.bodyColumns
  const active = selected
  const current = editor?.version === revision ? editor.preview : undefined
  const count = Math.max(1, Math.floor((width - 22) / 14))
  const offset = page >= items.length ? 0 : page
  const visibleItems = items.slice(offset,offset+count)
  const more = items.length > count
  const gallery = !hasDesktop() || !!editor?.preview || items.some(i => i.kind !== 'image')
  const hint = !gallery && !more && width >= 70 && items.length === 1 && items[0]?.kind === 'image'
  const short = width < 42
  const peekRows = Math.min(4,e.props.maxRows - 1)
  return <Box flexDirection="column">
    {below}
    {!editor?.inline && !selected && hover?.kind === 'text' && visibleItems.includes(hover) && peekRows > 0 && textPeek($.ui.resolve(e),hover,width,peekRows)}
    <Box flexDirection="row" columnGap={1}>
      {selected ? <Text color="suggestion" bold>{short ? 'All · Esc' : 'Selected · Esc cancel'}</Text> : visibleItems.map(b => gallery
        ? <Box key={`attachment:${b.start}:${b.id}`}>
          {(b.kind === 'image' || b.kind === 'text') && <Box display="none" hover={{display:'flex'}} position="absolute" left={0} top={0}>
            <Client key={`peek:${b.start}:${b.id}`} module="./hover.tsx" height={1} width={1} />
          </Box>}
          <Button key={`paste:${b.start}`} plain onPress={async () => { await setHover($); await open($,b) }}><Text color="claude" inverse={current === b} bold={current === b}>{`[${titleOf(b)}]`}</Text></Button>
        </Box>
        : <Client key={items.find(i => i.kind === 'image' && i.id === b.id) === b ? `chip:${b.id}` : `chip:${b.id}:${b.start}`} module="./chip.tsx" props={{label:`[Image #${b.id}]`}} />)}
      {!selected && more && <Button key="more" plain onPress={() => {
        page = page+count >= items.length ? 0 : page+count
        draw($)
        return setHover($)
      }}>{page ? '›' : `+${items.length-count}`}</Button>}
      {hint && !selected && <Text dimColor>hover to preview · click to open</Text>}
      {width >= 36 && !selected && <Button key="all" plain onPress={() => select($)}>All</Button>}
      {active && plain(active.text) && <Button key="copy-all" plain onPress={() => selected === active ? copy($,active.text) : undefined}>Copy</Button>}
      <Button key="edit" plain onPress={() => open($)}>{items.length ? 'View' : 'Edit'}</Button>
    </Box>
  </Box>
}
export function studio (on: Parameters<Register>[0], config: Parameters<Register>[1]) {
  options = config
  images = options.imagePreview !== false
  pastes = options.textPreview !== false
  on('command.run', {command:'studio'}, async ($) => { await open($); return {} })
  on('ui.close',{id:ID},($,e,next) => {
    if (e.origin.kind !== 'plugin' || reseating !== editor) {
      const wasPreview = editor?.preview
      editor = undefined
      if (wasPreview) draw($)
    }
    return next(e)
  })
  on('ui.render',{component:'Pane',requestId:ID},($,e,next) => e.surface === 'terminal' ? pane($,e) : next(e))
  on('ui.render',{component:'BesidePrompt',surface:'terminal'},async ($,e,next) => e.surface === 'terminal' ? hoverCard($,e,await next(e)) : next(e))
  on('ui.message',{component:'AbovePrompt',element:/^peek:/},async ($,e,next) => {
    const item = items.find(b => `peek:${b.start}:${b.id}` === e.element)
    const over = (e.data as {isOver?:boolean} | null)?.isOver
    if (item && !selected && over === true) await setHover($,item)
    else if (item && item === hover && over === false) await setHover($)
    return next(e)
  })
  // 纯图标签保留桌面单击；浮窗和对话卡片均不可用时，BesidePrompt 仍能显示小图。
  if (images) on('ui.message',{component:'AbovePrompt',element:/^chip:/},async ($,e,next) => {
    const [,id,start] = e.element.split(':')
    const item = items.find(b => b.kind === 'image' && b.id === Number(id) && (!start || b.start === Number(start)))
    const result = await next(e)
    if (!item || !items.includes(item) || selected) return result
    const data = e.data as {isOver?:boolean;isClicked?:boolean} | null
    const target = data?.isOver && !data.isClicked ? item : hover === item ? undefined : hover
    if (hover !== target) { hover = target; draw($) }
    return result
  })
  on('ui.focus', {plugin:'*'},async ($,e,next) => { if (selected && e.element !== 'copy-all') await cancel($); return next(e) })
  on('ui.key',{component:'Prompt',key:['ctrl+x s','ctrl+x e','ctrl+x i','f6']},async ($,e,next) => {
    if (options.shortcuts === false || e.action || e.shift || e.meta) return next(e)
    if (e.key === 'ctrl+x s' || e.key === 'f6') await select($)
    else if (editor && await showing($)) $.ui.toast('Esc closes the editor')
    else await open($)
    return {}
  })
  if (options.ctrlA === true && options.shortcuts !== false) {
    on('ui.key',{component:'Prompt',key:'a',ctrl:true},async ($,e,next) => {
      if (e.meta || e.shift || e.action || editor) return next(e)
      await select($); return {}
    })
  }
  // 光标位于边界时 Delete 或 Backspace 可能根本不产生 prompt.edit。
  on('ui.key',{component:'Prompt',key:['delete','backspace']},async ($,e,next) => {
    const b = selected
    if (!b || e.action || e.meta || e.ctrl || e.shift) return next(e)
    if (e.key === 'delete' ? b.cursor < b.text.length : b.cursor > 0) return next(e)
    $.ui.toast(e.key === 'delete' ? 'Use Backspace to delete with native undo' : 'Use Delete to delete with native undo')
    return {}
  })
  // 非空草稿会使宿主拒绝面板抢焦点。未取得焦点时不能让 Enter 误发原草稿。
  on('ui.key',{component:'Prompt',key:'return'},async ($,e,next) => {
    if (!editor || !await showing($)) return next(e)
    $.ui.toast('Click the editor or press Esc first'); return {}
  })
  on('ui.key',{component:'Prompt',key:'escape'},async ($,e,next) => {
    const activeEditor = editor
    if (activeEditor && await showing($) && editor === activeEditor) {
      await $.ui.close({id:ID}); return {}
    }
    if (!selected) { ++paintId; return next(e) }
    await cancel($); return {}
  })
  on('prompt.change', ($,e,next) => {
    if (selected && e.origin.kind === 'engine' && e.text !== selected.text && opaque(e.text)) {
      $.ui.toast('Native paste inserted · Ctrl+_ to undo, then delete selection before pasting')
    }
    ++paintId; selected = undefined
    originals.clear()
    if (last === e.text) { ++revision; draw($) }
    observe($,e.text)
    return next(e)
  })
  on('prompt.edit',async ($,e,next) => {
    const token = lifecycle
    const openEditor = editor
    if (openEditor && (e.inputText || e.start !== e.end) && await showing($) && token === lifecycle && editor === openEditor) {
      openEditor.error = 'Click the field to edit · Esc to close'; draw($)
      return {text:e.text,cursor:e.cursor}
    }
    if (token !== lifecycle) return next(e)
    const range = planEdit(selected,e)
    const wasSelected = !!selected
    selected = undefined; ++paintId
    const change = range ? {...e,...range} : e
    const result = await next(change)
    if (token !== lifecycle) return result
    if (change.inputText && opaque(change.inputText)) originals.clear()
    observe($,result.text)
    if (wasSelected) draw($)
    if (change.inputText) own($,change.text.slice(0,change.start),change.text.slice(change.end),change.inputText,result.text)
    if (images && (result.text.includes('[Image #') || e.text.includes('[Image #'))) await trackEdit($,result.text)
    return result
  })
}
