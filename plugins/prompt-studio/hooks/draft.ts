import type { PromptBox, PromptEditInput } from 'claude-code'

export type Block = { kind: 'image' | 'text' | 'PDF' | 'File' | 'Document'; id: number; label: string; start: number; end: number }
export function titleOf (b: Block) {
  return `${b.kind === 'image' ? 'Image' : b.kind === 'text' ? 'Text' : b.kind} #${b.id}`
}
export const LIMIT = 128 * 1024

// 偏移与 PromptBox 一致，使用 UTF-16；显示编号不是附件身份。
export function blocks (text: string): Block[] {
  const found: Block[] = []
  for (const match of text.matchAll(/\[(Image|Pasted text|PDF|File|Document) #(\d+)(?: \+\d+ lines?)?\]/g)) {
    const start = match.index!
    const kind = match[1] === 'Image' ? 'image' : match[1] === 'Pasted text' ? 'text' : match[1] as 'PDF' | 'File' | 'Document'
    const id = Number(match[2])
    // 非标准编号不能经数字转换后指向另一附件；图片没有行数后缀。
    if (!Number.isSafeInteger(id) || String(id) !== match[2] || (kind === 'image' && match[0] !== `[Image #${id}]`)) continue
    found.push({ kind, id, label: match[0], start, end: start + match[0].length })
  }
  return found
}

export const opaque = (text: string) => /\[(?:Image|Pasted text|Document|PDF|File) #/i.test(text)
export const plain = (text: string) => text.length <= LIMIT && !opaque(text)

export function planEdit (selected: PromptBox | undefined, edit: PromptEditInput) {
  if (!selected || selected.text !== edit.text || selected.cursor !== edit.cursor || edit.text.length > LIMIT || !plain(edit.inputText)) return
  if (!edit.inputText && edit.start === edit.end) return
  return { start: 0, end: edit.text.length }
}

// 只在同一次写入确实把原文替换为唯一的新标签时关联，不跨历史、不猜测缓存文件。
export function capture (left: string, right: string, raw: string, actual: string) {
  if (!plain(raw) || (!raw.includes('\n') && raw.length < 800) || !actual.startsWith(left) || !actual.endsWith(right)) return
  const label = actual.slice(left.length, actual.length - right.length)
  const [b] = blocks(label)
  if (b?.kind !== 'text' || b.label !== label || (left + right).includes(label)) return
  return { label, raw }
}
