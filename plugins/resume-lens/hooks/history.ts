import type { EngineInterface } from 'claude-code'
import { scanner, type Summary } from './core'

export type Entry = {
  id: string; size: number; updated: number; summary?: Summary; partial?: boolean; error?: string
}
const HEAD = 16 * 1024, TAIL = 80 * 1024, CHUNK = 512 * 1024

// 每个可见字段均在送往界面前脱敏，按行拼批，不把 JSON 本身交给替换器。
async function redact($: EngineInterface, s: Summary) {
  const fields = [s.title, s.branch, s.lastPrompt, s.lastReply, ...s.models, ...s.files, ...s.tools,
    ...s.turns.flatMap(t => [t.prompt, t.reply])]
  const safe: string[] = []
  for (let i = 0; i < fields.length; i += 150) {
    const part = fields.slice(i, i + 150)
    const masked = (await $.session.redact(part.join('\n'))).split('\n')
    if (masked.length !== part.length) throw new Error('REDACTION')
    safe.push(...masked)
  }
  let pos = 0
  const take = () => safe[pos++]!
  s.title = take(); s.branch = take(); s.lastPrompt = take(); s.lastReply = take()
  s.models = s.models.map(take); s.files = s.files.map(take); s.tools = s.tools.map(take)
  for (const t of s.turns) { t.prompt = take(); t.reply = take() }
  return s
}

export function reason(error: unknown) {
  return String(error).match(/\b(?:ENOENT|EACCES|EPERM|EIO|REDACTION|SHORT_READ|CHANGED)\b/)?.[0] ?? '请检查权限或记录格式'
}

export async function readEntry($: EngineInterface, dir: string, entry: Entry, full: boolean, active: () => boolean) {
  const path = dir + entry.id + '.jsonl'
  const file = await $.fs.stat(path)
  // 列表中的大小和时间只是排序快照，打开详情时会话可能已经追加了多轮。
  if (file.isLink || file.kind !== 'file' || !file.size) throw new Error('CHANGED')
  if (!active()) return
  const scan = scanner(), size = file.size
  const partial = !full && size > HEAD + TAIL
  if (partial) {
    const start = (await $.fs.read(path, { offset: 0, length: HEAD })).split('\n')
    start.pop()
    start.forEach(scan.line)
    scan.gap()
    if (!active()) return
    const end = (await $.fs.read(path, { offset: size - TAIL - 1, length: TAIL + 1 })).split('\n')
    end.slice(1).forEach(scan.line)
  } else if (size <= CHUNK) {
    const text = await $.fs.read(path, { offset: 0, length: size })
    text.split('\n').forEach(scan.line)
  } else {
    // 本机引擎的 TextDecoder 不保留流式解码状态。在换行处分块，整行解码。
    const decoder = new TextDecoder()
    let pending = new Uint8Array(0), dropping = false
    for (let offset = 0; offset < size && active();) {
      const length = Math.min(CHUNK, size - offset)
      const { base64 } = await $.fs.read(path, { as: 'bytes', offset, length })
      const bytes = (Uint8Array as typeof Uint8Array & { fromBase64(s: string): Uint8Array }).fromBase64(base64)
      if (bytes.length !== length) throw new Error('SHORT_READ')
      offset += length
      const joined = new Uint8Array(pending.length + bytes.length)
      joined.set(pending); joined.set(bytes, pending.length)
      const start = dropping ? joined.indexOf(10) + 1 : 0
      if (dropping && !start) continue
      dropping = false
      const end = offset === size ? joined.length : joined.lastIndexOf(10) + 1
      if (end > start) decoder.decode(joined.subarray(start, end)).split('\n').forEach(scan.line)
      dropping = joined.length - end > 2 * 1024 * 1024
      if (dropping) scan.skip()
      pending = dropping ? new Uint8Array(0) : joined.slice(end)
    }
  }
  if (!active()) return
  const summary = await redact($, scan.finish())
  if (active()) Object.assign(entry, { summary, partial, size, updated: file.mtimeMs, error: '' })
}
