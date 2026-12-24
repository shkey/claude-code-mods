import type { FsEntry } from 'claude-code'

export const candidates = (entries: FsEntry[], current: string) => entries
  .filter(f => f.kind === 'file' && !f.isLink && f.size > 0 &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.jsonl$/i.test(f.name))
  .map(f => ({ id: f.name.slice(0, -6), size: f.size, updated: f.mtimeMs }))
  .filter(f => f.id !== current)
  .sort((a, b) => b.updated - a.updated)

export type Turn = { prompt: string; reply: string; at: number; calls: number }
export type Summary = {
  title: string; lastPrompt: string; branch: string; created: number; models: string[]; context?: number
  turns: Turn[]; prompts: number; tools: string[]; calls: number; files: string[]
  compactions: number; skipped: number; lastReply: string
}

// 本地记录不可信，只取可见文本。限制单条长度，不渲染 Markdown 或链接。
export function clean(value: unknown, limit = 600): string {
  if (typeof value !== 'string') return ''
  const text = value.replace(/<system-reminder\b[^>]*>[\s\S]*?(?:<\/system-reminder>|$)/gi, '')
    .replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Bidi_Control}]/gu, '').trim()
  return text.length <= limit ? text : text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
}

function windowSize(usage: any): number | undefined {
  const last = Array.isArray(usage?.iterations) ? usage.iterations.at(-1) : usage
  if (typeof last?.input_tokens !== 'number') return undefined
  const values = [last.input_tokens, last.output_tokens ?? 0, last.cache_read_input_tokens ?? 0, last.cache_creation_input_tokens ?? 0]
  if (!values.every(n => Number.isSafeInteger(n) && n >= 0)) return undefined
  return values.reduce((a, b) => a + b, 0)
}

function recent(items: string[], item: string) {
  if (!item) return
  const index = items.indexOf(item)
  if (index >= 0) items.splice(index, 1)
  items.push(item)
  if (items.length > 32) items.shift()
}

export function scanner() {
  const s: Summary = { title: '', lastPrompt: '', branch: '', created: 0, models: [], turns: [], prompts: 0,
    tools: [], calls: 0, files: [], compactions: 0, skipped: 0, lastReply: '' }
  let custom = '', ai = '', first = ''
  let turn: Turn | undefined
  function line(raw: string) {
    if (!raw.trim()) return
    let o
    try { o = JSON.parse(raw) } catch { s.skipped++; return }
    if (!o || o.isSidechain || o.isMeta || o.isCompactSummary || o.isApiErrorMessage) return
    if (o.type === 'last-prompt') s.lastPrompt = clean(o.lastPrompt)
    if (o.type === 'custom-title') custom = clean(o.customTitle, 160)
    if (o.type === 'ai-title') ai = clean(o.aiTitle, 160)
    if (o.type === 'system' && o.subtype === 'compact_boundary') {
      s.compactions++
      s.context = undefined
    }
    if (o.type !== 'user' && o.type !== 'assistant') return
    const at = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) || 0 : 0
    if (!s.created && at) s.created = at
    s.branch = clean(o.gitBranch, 100) || s.branch
    const m = o.message, blocks = Array.isArray(m?.content) ? m.content : []
    const text = clean(typeof m?.content === 'string' ? m.content : blocks
      .filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join(' '))
    if (o.type === 'user') {
      if (!text || ['peer', 'plugin', 'task-notification', 'auto-continuation'].includes(o.origin?.kind) ||
        /^(?:<(?:(?:local-)?command-|bash-|task-notification|user-prompt-submit-hook|cross-session-message|agent-message|teammate-message)|\[Request interrupted by user)/.test(text)) return
      first ||= clean(text, 160)
      turn = { prompt: text, reply: '', at, calls: 0 }
      s.prompts++
      s.turns.push(turn)
      if (s.turns.length > 100) s.turns.shift()
      return
    }
    if (m?.model === '<synthetic>') return
    recent(s.models, clean(m?.model, 100))
    if (m?.usage) s.context = windowSize(m.usage)
    if (text) {
      s.lastReply = text
      if (turn) turn.reply = text
    }
    for (const b of blocks) {
      if (b?.type !== 'tool_use') continue
      s.calls++
      if (turn) turn.calls++
      if (s.tools.length < 4096) s.tools.push(clean(b.name, 64) || 'Tool')
      if (['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(b.name))
        recent(s.files, clean(b.input?.file_path ?? b.input?.notebook_path, 240))
    }
  }
  return {
    line,
    skip() { s.skipped++ },
    gap() {
      // 文件中段尚未读取，绝不把首尾拼成同一轮问答。
      turn = undefined
      s.turns = []; s.lastPrompt = ''; s.prompts = 0; s.lastReply = ''; s.context = undefined
      s.calls = 0; s.tools = []; s.files = []; s.compactions = 0; s.models = []
    },
    finish() { s.title = custom || ai || first; return s },
  }
}

export function summarize(lines: string[]) {
  const scan = scanner()
  for (const row of lines) scan.line(row)
  return scan.finish()
}

export function matches(id: string, s: Summary, query: string) {
  if (!query.trim()) return true
  const text = [id, s.title, s.lastPrompt, s.branch, ...s.models, ...s.files, s.lastReply,
    ...s.turns.map(t => t.prompt + ' ' + t.reply)].join(' ').toLowerCase()
  return query.toLowerCase().trim().split(/\s+/).every(word => text.includes(word))
}

export function stamp(ms: number, year = false) {
  if (!ms) return '—'
  const d = new Date(ms), pad = (n: number) => String(n).padStart(2, '0')
  return `${year ? d.getFullYear() + '-' : ''}${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
