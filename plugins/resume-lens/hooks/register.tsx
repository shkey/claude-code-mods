import type { EngineInterface, Register, Timer } from 'claude-code'
import { candidates, clean, matches, stamp } from './core'
import { readEntry, reason, type Entry } from './history'

const ID = 'resume-lens'
const pages = ['概览', '对话', '活动']
const accent = '#80a9ed', green = '#4eb494', amber = '#d69752'
const batch = 24
const sizeLabel = (n: number) => n < 1048576 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`

// 只在面板打开期间持有预览，不写入会话状态或跨会话存储。
function browser(query = '') {
  return { query, dir: '', entries: [] as Entry[], loaded: 0, loading: false, error: '',
    selected: '', page: 0, offset: 0, detail: false,
    help: false, helpOffset: 0, notesOffset: 0, activityOffset: 0,
    view: { listWidth: 0, wide: false, header: 3, visible: 1, perPage: 1, total: 0, helpRows: 1 }, pending: undefined as Timer | undefined,
    scanning: false, generation: 0, resuming: false, notice: '' }
}

let state = browser()
const draw = ($: EngineInterface) => $.ui.invalidate('ui.render')
function cancelScan() {
  state.pending?.cancel()
  state.pending = undefined
  state.scanning = false
  state.generation++
}
const discard = () => { cancelScan(); state = browser() }
const results = () => state.entries.slice(0, state.loaded).filter(row =>
  !state.query.trim() || (row.summary ? matches(row.id, row.summary, state.query) : row.id.includes(state.query.trim())))

async function closeBrowser($: EngineInterface) {
  // 插件主动关闭时，不依赖自己的 ui.close 钩子再次收到调用。
  const b = state
  cancelScan()
  await $.ui.close({ id: ID })
  if (state === b) discard()
}

async function more($: EngineInterface) {
  const b = state
  if (b.loading) return
  b.loading = true
  draw($)
  const end = Math.min(b.entries.length, b.loaded + batch)
  while (state === b && b.loaded < end) {
    const group = b.entries.slice(b.loaded, Math.min(b.loaded + 4, end))
    await Promise.all(group.map(async row => {
      try { await readEntry($, b.dir, row, false, () => b === state) }
      catch (err) { row.error = reason(err) }
    }))
    if (state !== b) return
    b.loaded += group.length
    if (!b.selected) {
      b.selected = results()[0]?.id ?? ''
      scheduleScan($)
    }
    draw($)
  }
  b.loading = false
  if (state === b) draw($)
}

async function refresh($: EngineInterface, query: string) {
  cancelScan()
  const b = state = browser(query)
  b.loading = true
  draw($)
  try {
    const { transcriptPath } = await $.session.info()
    const dir = transcriptPath.slice(0, Math.max(transcriptPath.lastIndexOf('/'), transcriptPath.lastIndexOf('\\')) + 1)
    if (!dir || dir.length === 1) throw new Error('ENOENT')
    b.dir = dir
    if (await $.fs.exists(dir)) b.entries = candidates(await $.fs.list(dir), await $.session.id())
  } catch (err) { b.error = `无法读取项目会话 · ${reason(err)}` }
  if (b !== state) return
  b.loading = false
  await more($)
}

// 只为停留的会话补读。快速切换、关闭、搜索都会使旧任务失效。
function scheduleScan($: EngineInterface) {
  const b = state, row = b.entries.find(r => r.id === b.selected)
  if (!row?.partial || !row.summary || b.scanning || b.pending || b.resuming) return
  if (row.summary.turns.length && b.page !== 1) return
  const generation = b.generation
  b.pending = $.clock.after(180, async () => {
    if (state !== b || generation !== b.generation) return
    b.pending = undefined
    await scan($, row)
  })
}

async function scan($: EngineInterface, row: Entry) {
  const b = state
  if (b.scanning || b.resuming || b.selected !== row.id || !b.entries.includes(row)) return
  cancelScan()
  const generation = b.generation
  b.scanning = true
  b.notice = ''
  draw($)
  const active = () => state === b && b.generation === generation && b.selected === row.id
  try { await readEntry($, b.dir, row, true, active) }
  catch (err) { if (active()) b.notice = `扫描失败 · ${reason(err)}` }
  if (active()) {
    b.scanning = false
    if (!results().includes(row)) {
      b.selected = results()[0]?.id ?? ''
      resetOffsets()
      scheduleScan($)
    }
    draw($)
  }
}

async function resume($: EngineInterface, row: Entry) {
  const b = state
  if (b.resuming || b.selected !== row.id || !results().includes(row) || !row.summary) return
  cancelScan()
  b.resuming = true
  b.notice = '正在恢复…'
  draw($)
  try {
    if (await $.session.id() === row.id) { b.notice = '已在该会话中'; return }
    if (b !== state) return
    const answer = await $.session.load({ id: row.id })
    if (answer.id === row.id) {
      await closeBrowser($)
      return
    }
    b.notice = '未切换：引擎拒绝恢复，请检查会话状态或使用 /resume。'
  } catch (err) { b.notice = `恢复失败 · ${reason(err)} · 请在空闲时重试或使用 /resume` }
  finally { b.resuming = false; if (b === state) draw($) }
}

function choose($: EngineInterface, id: string, detail: boolean) {
  if (state.resuming || !id) return
  if (state.selected !== id) {
    cancelScan()
    state.selected = id; resetOffsets(); state.notice = ''
  }
  state.detail = detail
  scheduleScan($)
  draw($)
}

function move($: EngineInterface, delta: number) {
  const rows = results()
  const current = rows.findIndex(r => r.id === state.selected)
  const target = rows[Math.min(rows.length - 1, Math.max(current + delta, 0))]
  if (target) choose($, target.id, state.detail)
}

// 概览和活动按行滚动，按终端单元格换行，避免中文或长路径把布局撑高。
function lines(text: string, width: number, limit = Infinity) {
  const result: string[] = []
  let line = '', cells = 0
  for (const char of text) {
    const size = char.codePointAt(0)! < 0x1100 ? 1 : 2
    if (line && cells + size > width) {
      if (result.length + 1 === limit) { line = [...line].slice(0, -1).join('') + '…'; break }
      result.push(line); line = ''; cells = 0
    }
    line += char; cells += size
  }
  return [...result, line]
}

const shortcuts = [
  ['j / ↓', '下一个会话'], ['k / ↑', '上一个会话'], ['PgDn / PgUp', '列表下一页 / 上一页'],
  ['鼠标 / 触控板', '左栏切会话，右栏滚动预览'], ['点击 / Enter', '选中会话，窄窗进入详情'],
  ['/', '搜索；回车返回列表'], ['1 / 2 / 3', '概览 / 对话 / 活动'], ['[ / ]', '预览上一页 / 下一页'],
  ['v', '窄窗切换列表和详情'], ['m', '加载更早的会话'], ['f', '立即扫描选中会话'],
  ['g', '刷新并保留搜索词'], ['r', '恢复选中会话'], ['?', '打开 / 返回快捷键帮助'], ['q / Esc', '关闭面板'],
] as const

function resetOffsets() {
  state.offset = state.notesOffset = state.activityOffset = 0
}

function toggleHelp($: EngineInterface) {
  state.help = !state.help
  state.helpOffset = 0
  draw($)
}

function offsetKey(page: number) {
  return page === 1 ? 'offset' : page === 2 ? 'activityOffset' : 'notesOffset'
}

function scrollDetail($: EngineInterface, delta: number) {
  const b = state, key = offsetKey(b.page)
  const last = Math.max(0, b.view.total - b.view.perPage)
  const start = Math.max(0, Math.min(last, b[key] + delta))
  if (start !== b[key]) { b[key] = start; draw($) }
}

function scrollHelp($: EngineInterface, delta: number) {
  const b = state
  b.helpOffset = Math.max(0, Math.min(shortcuts.length - b.view.helpRows, b.helpOffset + delta))
  draw($)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    discard()
    const result = await next(e)
    if (e.surface === 'terminal') await $.command.register({ name: ID, isTerminalOnly: true,
      description: '浏览、搜索并恢复当前项目会话', argumentHint: '[关键词]' })
    return result
  })
  on('command.run', { command: ID }, async ($, e) => {
    const opened = await $.ui.open({ id: ID, title: '会话回览  /  Resume Lens', placement: 'full',
      focus: true, closeOnEscape: true, backgroundColor: 'transparent', rows: 32 })
    if (!opened.isPlaced) return { text: '当前终端无法打开会话回览。', isTextDisplayOnly: true }
    await refresh($, clean(e.args, 160))
    return {}
  })
  on('ui.close', { id: ID }, async (_, e, next) => {
    const result = await next(e)
    discard()
    return result
  })

  // 只接管本面板的用户滚动。不能把边界事件交回外层，否则标题和搜索框也会滚走。
  on('ui.scroll', { component: 'Pane', requestId: ID }, ($, e, next) => {
    if (e.origin.kind !== 'person') return next(e)
    const b = state, v = b.view, p = e.pointer
    if (b.help) scrollHelp($, e.by)
    else if (e.by && (!p || p.row >= v.header)) {
      const list = v.wide ? !p || p.column < v.listWidth : !b.detail
      if (list) move($, Math.sign(e.by) * Math.min(v.visible, Math.ceil(Math.abs(e.by) / 3)))
      else if (!v.wide || (p && p.column >= v.listWidth + 3)) scrollDetail($, e.by)
    }
    return {}
  })

  on('ui.message', { component: 'Pane', requestId: ID, element: 'sessions' }, async ($, e, next) => {
    const result = await next(e)
    const event = e.data as { pick?: unknown; key?: unknown; selected?: unknown } | null
    const b = state
    if (!event || b.resuming) return result
    if (b.help) return result
    if (typeof event.pick === 'string' && results().some(r => r.id === event.pick)) {
      choose($, event.pick, true)
      return result
    }
    const key = event.key
    if (typeof key !== 'string') return result
    if (key === 'down' || key === 'j') move($, 1)
    else if (key === 'up' || key === 'k') move($, -1)
    else if (key === '?') toggleHelp($)
    else if (key === 'pageup' || key === 'pagedown') move($, key === 'pageup' ? -b.view.visible : b.view.visible)
    else if (key === 'return' || key === 'v') choose($, b.selected, true)
    else if (key === '/') await $.ui.focus({ requestId: ID, key: 'query' })
    else if (key === 'q') await closeBrowser($)
    else if (key === 'g') await refresh($, b.query)
    else if (key === 'm') await more($)
    else if (/^[123]$/.test(key)) { b.page = Number(key) - 1; scheduleScan($); draw($) }
    else if (event.selected === b.selected) {
      const row = results().find(r => r.id === b.selected)
      if (row && key === 'r') await resume($, row)
      if (row?.partial && key === 'f') await scan($, row)
      if (row && (key === '[' || key === ']')) scrollDetail($, key === '[' ? -b.view.perPage : b.view.perPage)
    }
    return result
  })

  on('ui.render', { component: 'Pane', requestId: ID }, ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const { Box, Text, Button, Input, Client } = $.ui.resolve(e)
    const b = state, width = e.props.bodyColumns, height = e.props.scroll.bodyRows
    const wide = width >= 94, listWidth = wide ? Math.min(55, Math.floor(width * 0.37)) : width
    const rows = results(), index = rows.findIndex(r => r.id === b.selected), row = rows[index]
    const s = row?.summary, turns = s?.turns ?? [], last = turns.at(-1)
    const header = width < 64 ? 4 : 3
    const paneRows = Math.max(1, height - header)
    const hasFooter = b.loading || b.loaded < b.entries.length
    const cardSpace = Math.max(1, paneRows - 1 - Number(hasFooter))
    const visible = Math.max(1, Math.floor(cardSpace / 3))
    const detailWidth = wide ? width - listWidth - 3 : width
    Object.assign(b.view, { listWidth, wide, header, visible, helpRows: Math.max(1, height - 3) })
    if (b.help) {
      const count = b.view.helpRows
      const first = Math.max(0, Math.min(b.helpOffset, shortcuts.length - count))
      return <Box flexDirection="column" height={height} overflow="hidden">
        <Box gap={2}>
          <Text color={green} bold>快捷键 · Resume Lens</Text>
          <Button key="help" plain hotkey="?" onPress={() => toggleHelp($)}>返回</Button>
          <Button key="close" plain hotkey="q" onPress={() => closeBrowser($)}>关闭</Button>
        </Box>
        <Text dimColor wrap="truncate">搜索框内按回车退出输入，列表聚焦时可用方向键。</Text>
        {shortcuts.slice(first, first + count).map(([key, label]) => <Box key={key} height={1}>
          <Box width={16}><Text color={accent} bold>{key}</Text></Box><Text wrap="truncate">{label}</Text>
        </Box>)}
        {count < shortcuts.length && <Box gap={2}>
          <Button key="help-prev" plain hotkey="[" onPress={() => scrollHelp($, -count)}>上一页</Button>
          <Button key="help-next" plain hotkey="]" onPress={() => scrollHelp($, count)}>下一页</Button>
        </Box>}
      </Box>
    }
    const start = Math.max(0, Math.min(index - Math.floor(visible / 2), rows.length - visible))
    const search = (text: string) => {
      if (b !== state || b.resuming) return
      b.query = text; b.selected = results()[0]?.id ?? ''; b.detail = false
      cancelScan()
      resetOffsets(); b.notice = ''; scheduleScan($); draw($)
    }
    const title = (r: Entry) => r.summary?.title || r.summary?.turns.at(-1)?.prompt || `会话 ${r.id.slice(0, 8)}`
    const cards = rows.slice(start, start + visible).map(r => {
      const prompt = r.summary?.turns.at(-1)?.prompt || r.summary?.lastPrompt
      return {
        id: r.id, title: title(r), error: !!r.error,
        meta: `${stamp(r.updated)} · ${r.summary?.branch || '—'} · ${sizeLabel(r.size)}`,
        preview: r.error || (prompt && prompt !== title(r) ? prompt : r.summary?.lastReply || r.id.slice(0, 8)),
      }
    })
    const list = <Box flexDirection="column" width={listWidth} height={paneRows} overflow="hidden">
      <Text color={green} bold wrap="truncate">当前项目  {index + 1} / {rows.length}<Text dimColor>   最近更新</Text></Text>
      <Box height={cardSpace} flexShrink={0} flexDirection="column" overflow="hidden">
      {!!cards.length && <Client key="sessions" module="./list.tsx" autoFocus width={listWidth} height={cards.length * 3}
        props={{ rows: cards, selected: b.selected }} />}
      {!rows.length && !b.loading && <Text dimColor>{b.error || (b.query ? '已读预览中没有匹配项' : '当前项目暂无其他会话')}</Text>}
      </Box>
      {b.loading ? <Text dimColor>正在读取预览…</Text> : b.loaded < b.entries.length &&
        <Button key="more" plain hotkey="m" onPress={() => more($)}>加载更早的会话 · {b.loaded}/{b.entries.length}</Button>}
    </Box>
    const extra = Number(!!b.notice) + Number(!!row?.error) + Number(!!row?.partial) + Number(!!s?.skipped)
    const bodyRows = Math.max(1, paneRows - 2 - extra - Number(detailWidth < 42))
    // 每轮最多一行标题、两行提问、三行回复；轮次间留一行，首轮前不留空。
    const turnSpace = Math.max(1, bodyRows - 1)
    const perPage = Math.max(1, Math.floor((turnSpace + 1) / 7))
    const history = turns.slice().reverse().slice(b.offset, b.offset + perPage)
    const counts = new Map<string, number>()
    for (const tool of s?.tools ?? []) counts.set(tool, (counts.get(tool) ?? 0) + 1)
    const info = []
    if (s && row && b.page === 0) {
      info.push(<Text wrap="truncate">创建  {stamp(s.created, true)}    更新  {stamp(row.updated, true)}</Text>,
        <Text wrap="truncate">模型  {s.models.at(-1) || '—'}    分支  {s.branch || '—'}</Text>,
        <Text wrap="truncate">上下文约 {s.context === undefined ? '—' : `${s.context} tokens`}  ·  {row.partial && !s.prompts ? '轮次待确认' : `${s.prompts} 轮`}  ·  {s.calls} 次工具  ·  {s.compactions} 次压缩</Text>,
        <Text dimColor wrap="truncate">{row.id}  ·  {sizeLabel(row.size)}</Text>,
        <Text bold color={green}>最后提问  <Text dimColor>{stamp(last?.at ?? 0)}</Text></Text>)
      for (const text of lines(last?.prompt || s.lastPrompt || '未见用户提问', detailWidth, 3)) info.push(<Text wrap="truncate">{text}</Text>)
      info.push(<Text bold color={accent}>{last ? '本轮最后回复' : '最近回复'}</Text>)
      for (const text of lines((last ? last.reply : s.lastReply) || '未见文字回复', detailWidth, 5)) info.push(<Text wrap="truncate">{text}</Text>)
      if (turns.length > 1) info.push(<Text bold color={green}>此前提问</Text>)
      turns.slice(-5, -1).reverse().forEach((t, i) => info.push(<Button key={`turn:${i}`} plain onPress={() => {
        b.page = 1; b.offset = i + 1; scheduleScan($); draw($)
      }}><Text dimColor>{stamp(t.at)}  </Text><Text>{clean(t.prompt, Math.max(1, Math.floor((detailWidth - 16) / 2)))}</Text></Button>))
    } else if (s && b.page === 2) {
      info.push(<Text color={green} bold>使用过的模型 · 最近优先</Text>)
      for (const text of lines(s.models.slice().reverse().join('  ·  ') || '—', detailWidth)) info.push(<Text wrap="truncate">{text}</Text>)
      info.push(<Text color={green} bold wrap="truncate">工具调用 · {s.calls} 次{s.calls > s.tools.length ? '（仅列前 4096 次分布）' : ''}</Text>)
      const usage = [...counts].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} ×${n}`).join('   ')
      for (const text of lines(usage || '—', detailWidth)) info.push(<Text wrap="truncate">{text}</Text>)
      info.push(<Text color={green} bold wrap="truncate">最近涉及的文件 <Text dimColor>含读取，不代表已修改</Text></Text>)
      if (!s.files.length) info.push(<Text dimColor>未记录文件路径</Text>)
      for (const file of s.files.slice().reverse()) info.push(<Text wrap="truncate-middle">{file}</Text>)
    }
    const total = b.page === 1 ? turns.length : info.length
    const capacity = b.page === 1 ? perPage : Math.max(1, bodyRows - Number(total > bodyRows))
    Object.assign(b.view, { perPage: capacity, total })
    const offset = b.page === 1 ? b.offset : Math.min(b[offsetKey(b.page)], Math.max(0, total - capacity))
    const pager = <Box flexDirection="row" gap={2} height={1} overflow="hidden">
      <Text dimColor>{total ? `${offset + 1}–${Math.min(total, offset + capacity)} / ${total}${b.page === 1 ? ' · 新到旧' : ''}` : row?.partial ? '最近片段' : '暂无问答'}</Text>
      {offset > 0 && <Button key="newer" hotkey="[" plain onPress={() => scrollDetail($, -capacity)}>上一页</Button>}
      {offset + capacity < total && <Button key="older" hotkey="]" plain onPress={() => scrollDetail($, capacity)}>下一页</Button>}
    </Box>
    const detail = row && <Box flexDirection="column" width={detailWidth} height={paneRows} overflow="hidden">
      <Text bold color={accent} wrap="truncate">{title(row)}</Text>
      <Box flexDirection="row" gap={2} flexWrap="wrap">
        {pages.map((page, i) => <Button key={`page:${i}`} plain hotkey={String(i + 1)} onPress={() => { b.page = i; scheduleScan($); draw($) }}>
          <Text bold={i === b.page} color={i === b.page ? green : undefined} underline={i === b.page}>{page}</Text></Button>)}
        {s && <Button key={`resume:${row.id}`} hotkey="r" plain label="恢复会话" onPress={() => resume($, row)}>
          <Text color="#10251e" backgroundColor="#6ee7b7" bold> 恢复会话 </Text>
        </Button>}
      </Box>
      {b.notice && <Text color={amber} wrap="truncate">{b.notice}</Text>}
      {row.error && <Text color={amber}>无法预览 · {row.error} · 请刷新</Text>}
      {row.partial && <Box flexDirection="row" gap={1} flexWrap="wrap">
        <Text color={amber}>{b.pending || b.scanning ? '正在补全对话…' : '仅尾段统计'}</Text>
        {!b.scanning && <Button key="scan" plain hotkey="f" onPress={() => scan($, row)}>扫描全文件</Button>}
      </Box>}
      {!!s?.skipped && <Text color={amber}>已跳过 {s.skipped} 条异常记录</Text>}
      {s && b.page !== 1 && <Box flexDirection="column" height={bodyRows} overflow="hidden">
        {total > capacity && pager}
        {info.slice(offset, offset + capacity).map((line, i) => <Box key={`line:${i}`} height={1} flexShrink={0}>{line}</Box>)}
      </Box>}
      {s && b.page === 1 && <Box flexDirection="column" height={bodyRows} overflow="hidden">
        {pager}
        {!turns.length && row.partial && <Box flexDirection="column">
          {s.lastPrompt && <Text maxLines={3}>最近提问  {s.lastPrompt}</Text>}
          {s.lastReply && <Text maxLines={4}>最近回复  {s.lastReply}</Text>}
          {!s.lastPrompt && !s.lastReply && <Text dimColor>{b.scanning || b.pending ? '正在查找较早的提问…' : '尾段未包含问答，请重试扫描'}</Text>}
        </Box>}
        {history.map((t, i) => <Box key={`pair:${i}`} flexDirection="column" marginTop={i ? 1 : 0}>
          <Text color={green} bold>#{s.prompts - b.offset - i}   {stamp(t.at)}  <Text dimColor>工具 {t.calls}</Text></Text>
          <Text maxLines={turnSpace < 6 ? 1 : 2}>你     {t.prompt}</Text>
          <Text maxLines={Math.max(1, Math.min(3, turnSpace - 2))}><Text color={accent}>Claude </Text>{t.reply || '未见文字回复'}</Text>
        </Box>)}
      </Box>}
    </Box>
    return <Box flexDirection="column" height={height} overflow="hidden">
      <Box flexDirection="row" height={header - 2} gap={1} flexWrap="wrap" overflow="hidden">
        <Button key="prev" plain hotkey="k" onPress={() => move($, -1)}>↑ 上一个</Button>
        <Button key="next" plain hotkey="j" onPress={() => move($, 1)}>↓ 下一个</Button>
        <Button key="search" plain hotkey="/" onPress={() => $.ui.focus({ requestId: ID, key: 'query' })}>搜索</Button>
        <Button key="refresh" plain hotkey="g" onPress={() => refresh($, b.query)}>刷新</Button>
        {!wide && row && <Button key="toggle" plain hotkey="v" onPress={() => { b.detail = !b.detail; draw($) }}>{b.detail ? '列表' : '预览'}</Button>}
        <Button key="help" plain hotkey="?" onPress={() => toggleHelp($)}>帮助</Button>
        <Button key="close" plain hotkey="q" onPress={() => closeBrowser($)}>关闭</Button>
      </Box>
      <Input key="query" label="搜索" placeholder="标题、提问、回复、分支、文件、模型、ID" value={b.query}
        onInput={search} submitLabel="查看" onSubmit={async text => {
          search(text)
          if (b.selected) await $.ui.focus({ requestId: ID, key: 'sessions' })
        }}/>
      <Text dimColor>{'─'.repeat(Math.min(width, 300))}</Text>
      <Box flexDirection="row" height={paneRows} gap={wide ? 3 : 0} overflow="hidden">
        {(wide || !b.detail || !row) && list}
        {(wide || b.detail) && detail}
      </Box>
    </Box>
  })
}
