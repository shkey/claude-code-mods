import { atom, memberOf, read, update } from 'claude-code'
import type { Elements, EngineInterface, EventOf, ImageSource, Register, RenderElement } from 'claude-code'

import { blocks } from './draft'
import { fit, parseBmp, toCells } from './pixels'
import type { Pixels } from './pixels'
import { LINUX, MACOS, WINDOWS, WINDOWS_CONVERT, powershell } from './window'
import type { Picture, Shown } from '../types'

type Engine = EngineInterface
type RenderOf<C extends string> = Extract<EventOf['ui.render'], { component: C, surface: 'terminal' }>
type Bounds = { columns: number; rows: number }
type Ui = Elements['terminal']

// A transcript row: a card floats over the rows above the end of one.
type Row = RenderOf<'UserMessage' | 'AssistantMessage' | 'ToolUse' | 'ToolResult' | 'ToolGroup' | 'CommandOutput' | 'TurnDuration' | 'InfoNotice'>
type OnScreen = NonNullable<Row['props']['onScreen']>

const draft = atom({ plugin: 'prompt-studio', key: 'draft' } as const, [] as number[])
const pictures = atom({ plugin: 'prompt-studio', key: 'pictures' } as const, {} as Record<string, Picture>)
const shown = atom({ plugin: 'prompt-studio', key: 'shown' } as const, null as Shown | null)
const hosting = atom({ plugin: 'prompt-studio', key: 'hosting' } as const, false)

const imageBlocks = (text: string) => blocks(text).filter(block => block.kind === 'image')
const NOT_STORED = 'not stored in this session'
const UNSAFE_IMAGE = 'unsupported or unverified image'
const FILE_LIMIT = 32 * 1024 * 1024
const FORMAT = /^(?:png|jpe?g|gif|webp|bmp)$/
// The longest side a picture is shrunk to before it is sampled into cells, eight points a cell across.
const SOURCE_PIXELS = 800
const MAX_COLUMNS = 160
const MAX_ROWS = 48
// What the screen keeps under the transcript (the band's row, the prompt and its lines), and above
// its first row (the logo); the fewest rows a card is worth floating in, from the band's chips and
// from a sent prompt's.
const BOTTOM_ROWS = 7
const HEADER_ROWS = 4
const MIN_FLOAT_ROWS = 10
const MIN_CARD_ROWS = 6
// What a card adds around the picture: the border, and the caption under it.
const CARD_COLUMNS = 2
const CARD_ROWS = 3
// Under a sent prompt the engine lists its images, one a row, each after `  ⎿  `; the prompt's own
// first line starts after `❯ `, on the row after the blank one above it.
const LISTED_AT = 5
const PROMPT_AT = 2
const WAIT_MS = 200
const WAIT_TRIES = 15
// The longest side of the picture a terminal is sent to draw itself, and the most bytes it may take.
const VIEW_PIXELS = 1024
const VIEW_BYTES = 2 * 1024 * 1024
// The longest side of the picture in a window of its own, in points, and the most seconds it stays.
const WINDOW_SIZE = 800
const WINDOW_LIFE = 120
// How long after a card is drawn the terminal is asked whether it draws its picture, and how often.
const CHECK_MS = 100
const CHECK_TRIES = 20

/** The ids of the `[Image #N]` placeholders in a text, each once, in order. */
export const idsIn = (text: string) => [...new Set(imageBlocks(text).map(block => block.id))]

const sameIds = (a: readonly number[], b: readonly number[] = []) => a.length === b.length && a.every((id, i) => id === b[i])

const sizeOf = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`

// 终端只接收本次转换后已验证的内存字节，不让终端按可变路径重新读取。
let graphics = false
let isDrawing = false
let isChecking = false
// Whether a card may open in a window of its own here: the option on, a person at the terminal,
// not over SSH.
let desktop: Platform | undefined
export const hasDesktop = () => desktop !== undefined
let sessionId: string | undefined
let projectRoot: string | undefined
let endedId: string | undefined
let generation = 0
let rebinding = Promise.resolve()
let readyGeneration = -1
const live = (token: number) => token === generation && sessionId !== undefined
let folder: string | undefined
let madeFolder: string | undefined
// Claude Code's temp folder for every session of this user.
let temp: string | undefined
type Platform = 'macos' | 'linux' | 'windows' | 'other'
// The system the session runs on: what converts, opens and shows a picture there.
let platform: Promise<Platform> | undefined
type Tool = 'sips' | 'magick' | 'convert' | 'powershell'
type Command = { argv: string[]; env?: Record<string, string> }
// The converters each system is tried with, in order: sips on macOS, ImageMagick, and on Windows
// PowerShell's System.Drawing (there `convert` is the system's disk tool, never ImageMagick's).
const TOOLS: Record<Platform, Tool[]> = { macos: ['sips', 'magick', 'convert'], linux: ['magick', 'convert'], windows: ['magick', 'powershell'], other: ['magick', 'convert'] }
// The converter that worked here.
let tool: Tool | undefined
// Where a card opens in a window of its own, by the pointer: the system whose program shows it.
// The open window, if any, is tracked separately.
let windowing: Platform | undefined
let window: { id: number; isOpen: boolean } | undefined
// The pictures read, shrunk, by id; the cells drawn of them, by id and size.
const thumbs = new Map<number, Pixels>()
const loading = new Map<number,number>()
const failed = new Set<number>()
const pendingHistory = new Set<number>()
const cells = new Map<string, string>()
// 桌面和终端共用同一份已验证的 PNG。查看器启动前逐字节比对磁盘副本。
const views = new Map<number,{name:string; base64:string}>()
let viewer: {close():void} | undefined
// Each transcript row drawn, by requestId: which it is, when first drawn, whether in the batch the
// session (or a reload) starts by drawing, and which of its rows show. Whether that batch is still
// coming in. How many times a row was added or moved, and how many when the card opened. And the
// screen's height, as the last drawing said.
type Noted = { component: Row['component']; seen: number; isBatch: boolean; onScreen: OnScreen | null | undefined }
const rows = new Map<string, Noted>()
let seenRows = 0
let cachedOrder: Map<string, number> | undefined
let cachedOrderSeen = -1
// The module loads as the session starts or reloads, and the engine draws every row right after.
let isBatching = true
let seenAtLastLook = 0
let moves = 0
let movesShown = 0
let screenRows = 40
let draftIds: number[] = []
let hasShown = false

/** The system the session runs on, asked once. */
function platformOf ($: Engine) {
  platform ??= (async (): Promise<Platform> => {
    if ((await $.env.get('OS')) === 'Windows_NT') return 'windows'
    const name = (await $.process.run(['uname', '-s']).catch(() => undefined))?.stdout.trim()
    return name === 'Darwin' ? 'macos' : name === 'Linux' ? 'linux' : 'other'
  })()
  return platform
}

// Whether the session runs under WSL: Linux, on a Windows desktop.
let wsl: Promise<boolean> | undefined

/**
 * Whether the session runs under WSL, asked once. There the session is Linux, but the desktop, the
 * pointer and the viewer are Windows': the picture is converted, shown and opened by Windows' own.
 */
function wslOf ($: Engine) {
  wsl ??= (async () => (await platformOf($)) === 'linux' && (await $.env.get('WSL_DISTRO_NAME')) !== undefined)()
  return wsl
}

/**
 * A PowerShell command as WSL runs it: as `powershell.exe`, its variables crossing over through
 * WSLENV, the paths among them (`/p`) turned into their Windows form. Elsewhere, as it is.
 */
async function crossing ($: Engine, command: Command): Promise<Command> {
  if (command.argv[0] !== 'powershell' || !(await wslOf($))) return command
  const names = Object.keys(command.env ?? {}).map(name => (/^IMAGE_PREVIEW_(FILE|OUT)$/.test(name) ? `${name}/p` : name))
  const inherited = await $.env.get('WSLENV')
  return { argv: ['powershell.exe', ...command.argv.slice(1)], env: { ...command.env, WSLENV: [inherited, ...names].filter(Boolean).join(':') } }
}

function invalidateImages () {
  ++generation
  closeWindow()
  viewer?.close()
  viewer = undefined
  sessionId = projectRoot = folder = madeFolder = undefined
  thumbs.clear(); failed.clear(); loading.clear(); cells.clear(); views.clear()
  pendingHistory.clear()
  rows.clear()
  seenAtLastLook = seenRows = 0
  isBatching = true
  cachedOrder = undefined
  cachedOrderSeen = -1
  moves++
  draftIds = []
  hasShown = isDrawing = isChecking = false
}

/** 重新绑定时先失效内存缓存；等待原先的状态写入走完，再清理宿主状态。 */
async function follow ($: Engine) {
  const before = generation
  const [id,root] = await Promise.all([$.session.id(),$.session.root()]).catch(() => [])
  if (!id || !root || id === endedId || before !== generation) return
  if (id !== sessionId || root !== projectRoot) {
    invalidateImages()
    sessionId = id
    projectRoot = root
    const token = generation
    rebinding = Promise.all([rebinding.catch(() => undefined),changing]).then(async () => {
      if (!live(token)) return
      await update($, pictures, all => live(token) ? {} : all)
      await update($, draft, all => live(token) ? [] : all)
      if (!live(token)) return
      await change($, () => null)
      if (live(token)) {
        readyGeneration = token
        // 解绑期间绘制的面板尚未订阅图片状态，须在新绑定就绪后主动重绘。
        $.ui.invalidate('ui.render')
      }
    }).catch(() => {
      if (!live(token)) return
      invalidateImages()
      $.ui.log('Prompt Studio: could not reset image state; will retry',{to:'debug'})
    })
  }
  const token = generation
  await rebinding
  return live(token) && readyGeneration === token ? token : undefined
}

async function inSession ($: Engine, token: number) {
  if (!live(token)) return false
  const [id,root] = await Promise.all([$.session.id(),$.session.root()]).catch(() => [])
  return live(token) && id === sessionId && root === projectRoot
}

// 渲染阶段只读；不会在宿主绘图钩子里重绑会话或清理状态。
async function renderedSession ($: Engine) {
  const token = generation
  return readyGeneration === token && await inSession($,token) ? token : undefined
}

/**
 * Claude Code's temp folder: `<CLAUDE_CODE_TMPDIR or /tmp>/claude-<uid>`. Windows has no uid: there
 * it is `<CLAUDE_CODE_TMPDIR or the system's temp folder>\claude`.
 */
async function tempFolder ($: Engine) {
  if ((await platformOf($)) !== 'windows') {
    const base = ((await $.env.get('CLAUDE_CODE_TMPDIR')) || '/tmp').replace(/\/+$/, '')
    return `${base}/claude-${(await $.process.run(['id', '-u'])).stdout.trim()}`
  }
  // The system's temp folder as Node finds it: %TEMP%, %TMP%, or the one in Windows' own folder.
  const system = (await $.env.get('TEMP')) || (await $.env.get('TMP')) || `${(await $.env.get('SystemRoot')) || 'C:\\Windows'}\\temp`
  const base = ((await $.env.get('CLAUDE_CODE_TMPDIR')) || system).replace(/[\\/]+$/, '')
  return `${base}/claude`
}

/**
 * Claude Code's temp folder for this session, where a pasted image is stored as
 * `images/<N>.<ext>`: `<temp folder>/<project path, dashed>/<session id>`.
 */
const canonical = (path: string) => path.replaceAll('\\','/').replace(/\/+$/,'')

// 根路径可能经过系统的 /tmp 别名，但会话、images 与缓存目录都必须是其直属非链接目录。
async function directory ($: Engine, path: string, parent?: string) {
  const info = await $.fs.stat(path,{resolve:true}).catch(() => undefined)
  if (info?.kind !== 'dir' || info.isLink || !info.realPath) return
  const actual = canonical(info.realPath)
  if (parent === undefined || actual === `${parent}/${canonical(path).split('/').at(-1)}`) return actual
}

async function sessionFolder ($: Engine, token: number) {
  if (!live(token)) return
  if (folder) return folder
  const id = sessionId!
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) return
  const root = (temp ??= await tempFolder($))
  const actual = await directory($, root)
  if (!actual || !live(token)) return
  const names = new Set([projectRoot!, await $.session.cwd()].map(path => path.replace(/[^a-zA-Z0-9]/g, '-')))
  // 宿主对长项目名使用 200 字符前缀和后缀。只取会话元数据中的匹配目录名，
  // 不读转写内容、不枚举其他项目，目录仍须经过临时根和会话层级校验。
  if ([...names].some(name => name.length > 200)) {
    const info = await $.session.info().catch(() => undefined)
    if (!live(token)) return
    const scratch = canonical(info?.scratchpadDir ?? '').split('/')
    const transcript = canonical(info?.transcriptPath ?? '').split('/')
    const candidates = [scratch.at(-2) === id && scratch.at(-3),
      transcript.at(-1) === `${id}.jsonl` && transcript.at(-2)]
    for (const full of [...names]) {
      if (full.length <= 200) continue
      names.delete(full)
      const prefix = `${full.slice(0,200)}-`
      for (const name of candidates) {
        if (name && name.startsWith(prefix) && /^[a-z0-9]+$/i.test(name.slice(prefix.length))) names.add(name)
      }
    }
  }
  for (const name of names) {
    if (!live(token)) return
    const project = await directory($, `${root}/${name}`, actual)
    if (!project) continue
    const path = `${root}/${name}/${id}`
    const resolved = await directory($, path, project)
    if (!resolved || !await $.fs.exists(`${path}/images`)) continue
    if (live(token)) return (folder = path)
  }
}

async function childDirectory ($: Engine, token: number, child: 'images' | 'prompt-studio') {
  const path = await sessionFolder($,token)
  if (!path || !temp || !live(token)) return
  const root = await directory($,temp)
  const name = path.slice(temp.length+1).split('/')[0]!
  const project = root && await directory($,`${temp}/${name}`,root)
  const parent = project && await directory($,path,project)
  if (!parent || !live(token)) return
  const real = await directory($,`${path}/${child}`,parent)
  if (real && live(token)) return {path:`${path}/${child}`,real}
}

function matchesHeader (format: string, bytes: Uint8Array) {
  const prefix = (at: number, signature: number[]) => signature.every((n,i) => bytes[at+i] === n)
  const ascii = (at: number, signature: string) => [...signature].every((ch,i) => bytes[at+i] === ch.charCodeAt(0))
  switch (format) {
    case 'png': return prefix(0,[137,80,78,71,13,10,26,10])
    case 'jpg': case 'jpeg': return prefix(0,[255,216,255])
    case 'gif': return ascii(0,'GIF87a') || ascii(0,'GIF89a')
    case 'webp': return ascii(0,'RIFF') && ascii(8,'WEBP')
    case 'bmp': return ascii(0,'BM')
    default: return false
  }
}

async function checkedImage ($: Engine, folder: {path:string;real:string}, name: string, format: string, limit = FILE_LIMIT) {
  const path = `${folder.path}/${name}`
  const info = await $.fs.stat(path,{resolve:true}).catch(() => undefined)
  if (info?.kind !== 'file' || info.isLink || !info.realPath || canonical(info.realPath) !== `${folder.real}/${name}` || info.size < 8 || info.size > limit) return
  const {base64} = await $.fs.read(path,{as:'bytes',length:16})
  if (matchesHeader(format,Uint8Array.fromBase64(base64))) return {path,size:info.size,format}
}

async function fileOf ($: Engine, id: number, token: number) {
  const dir = await childDirectory($,token,'images')
  if (!dir) return
  const entries = (await $.fs.list(dir.path).catch(() => [])).filter(entry => entry.name.startsWith(`${id}.`))
  if (!entries.length) return
  const entry = entries[0]!
  const format = entry.name.slice(entry.name.lastIndexOf('.')+1)
  if (entries.length !== 1 || entry.kind !== 'file' || entry.isLink || !/^\d+\.[a-z]+$/.test(entry.name) || !FORMAT.test(format)) throw new Error(UNSAFE_IMAGE)
  const file = await checkedImage($,dir,entry.name,format)
  if (!file) throw new Error(UNSAFE_IMAGE)
  return file
}

/** Runs the first converter that works here, and remembers it. */
async function convert ($: Engine, commandOf: (tool: Tool) => Command) {
  // Under WSL, Windows' PowerShell converts where ImageMagick is not installed.
  const tools = (await wslOf($)) ? [...TOOLS.linux, 'powershell' as const] : TOOLS[await platformOf($)]
  for (const name of tool ? [tool] : tools) {
    const { argv, env } = await crossing($, commandOf(name))
    const result = await $.process.run(argv, env && { env }).catch(() => undefined)
    if (result?.exitCode === 0) {
      tool = name
      return true
    }
  }
  return false
}

/**
 * How `tool` writes `file` as `format` to `out`, its longest side `side` pixels (`n` stretched or
 * shrunk to it, `n>` only shrunk; none, as it is).
 */
function shrink (tool: Tool, file: string, out: string, format: 'bmp' | 'png', side?: string): Command {
  if (tool === 'sips') return { argv: ['sips', '-s', 'format', format, ...(side ? ['-Z', side.replace('>', '')] : []), file, '--out', out] }
  if (tool === 'powershell') {
    return { argv: powershell(WINDOWS_CONVERT), env: { IMAGE_PREVIEW_FILE: file, IMAGE_PREVIEW_OUT: out, IMAGE_PREVIEW_FORMAT: format, ...(side && { IMAGE_PREVIEW_SIZE: side.replace('>', '') }) } }
  }
  const size = side && `${side.replace('>', '')}x${side}`
  return { argv: [tool, file, ...(size ? ['-resize', size] : []), `${format === 'bmp' ? 'BMP3' : 'PNG'}:${out}`] }
}

/** Makes the mod's cache folder. */
async function makeFolder ($: Engine, path: string) {
  if (madeFolder === path) return
  const result = (await platformOf($)) !== 'windows' ? await $.process.run(['mkdir', '-p', path])
    : await $.process.run(powershell('New-Item -ItemType Directory -Force -Path $env:IMAGE_PREVIEW_OUT | Out-Null'), { env: { IMAGE_PREVIEW_OUT: path } })
  if (result.exitCode !== 0) throw new Error('cannot create preview cache')
  madeFolder = path
}

async function decode ($: Engine, file: string, dir: {path:string;real:string}, raster: string): Promise<Pixels> {
  const out = `${dir.path}/${raster}`
  const isConverted = await convert($, tool => shrink(tool,file,out,'bmp',String(SOURCE_PIXELS)))
  if (!isConverted) throw new Error('needs sips (macOS), ImageMagick or PowerShell (Windows) to read it')
  const bmp = await checkedImage($,dir,raster,'bmp',4*1024*1024)
  if (!bmp) throw new Error(UNSAFE_IMAGE)
  const {base64} = await $.fs.read(out,{as:'bytes',length:bmp.size})
  const bytes = Uint8Array.fromBase64(base64)
  if (bytes.length !== bmp.size) throw new Error(UNSAFE_IMAGE)
  const pixels = parseBmp(bytes)
  if (Math.max(pixels.width,pixels.height) > SOURCE_PIXELS) throw new Error(UNSAFE_IMAGE)
  return pixels
}

async function readPng ($: Engine, dir: {path:string;real:string}, name: string) {
  const file = await checkedImage($,dir,name,'png',VIEW_BYTES)
  if (!file) return
  const {base64} = await $.fs.read(file.path,{as:'bytes',length:VIEW_BYTES+1})
  const bytes = Uint8Array.fromBase64(base64)
  if (bytes.length !== file.size || !matchesHeader('png',bytes) || bytes.length < 45 ||
      !matchesEnd(bytes)) return
  return {path:file.path,base64}
}

function matchesEnd (bytes: Uint8Array) {
  // 文件以完整的零长度 IEND 块结束，不能把截断的转换结果交给查看器。
  return [0,0,0,0,73,69,78,68,174,66,96,130].every((v,i) => bytes[bytes.length-12+i] === v)
}

// 每次加载只从刚解码的 BMP 生成一次 PNG。转换失败的残留不会成为下次打开的输入。
async function normalizedPng ($: Engine, raster: string, token: number) {
  const dir = await childDirectory($,token,'prompt-studio')
  const source = dir && await checkedImage($,dir,raster,'bmp',4*1024*1024)
  if (!dir || !source || !await inSession($,token)) return
  const name = `${raster.slice(0,-4)}.png`
  const out = `${dir.path}/${name}`
  if (await $.fs.exists(out) || !await inSession($,token)) return
  if (!await convert($,tool => shrink(tool,source.path,out,'png',`${VIEW_PIXELS}>`))) return
  const png = await readPng($,dir,name)
  if (png && live(token)) return {name,base64:png.base64}
}

/** Reads and decodes an image for this generation; old tasks cannot publish or clear a new task. */
async function load ($: Engine, id: number) {
  const token = generation
  if (!live(token) || thumbs.has(id) || loading.has(id) || failed.has(id)) return
  loading.set(id,token)
  try { await loadPicture($,id,token) }
  finally { if (loading.get(id) === token) loading.delete(id) }
}

async function loadPicture ($: Engine, id: number, token: number) {
  let picture: Picture
  try {
    let file = await fileOf($,id,token)
    for (let tries = 0; !file && live(token) && tries < WAIT_TRIES; tries++) {
      await $.clock.sleep(WAIT_MS)
      file = await fileOf($,id,token)
    }
    if (!await inSession($,token)) return
    if (!file) throw new Error(NOT_STORED)
    const location = await sessionFolder($,token)
    if (!location) return
    const cache = `${location}/prompt-studio`
    // 不复用旧预览文件。如果目录存在但不是当前会话的直属真实目录，不写入。
    if (await $.fs.exists(cache) && !await childDirectory($,token,'prompt-studio')) throw new Error(UNSAFE_IMAGE)
    if (!await inSession($,token)) return
    await makeFolder($,cache)
    const dir = await childDirectory($,token,'prompt-studio')
    if (!dir) throw new Error('cannot access preview cache')
    if (!await inSession($,token)) return
    const raster = `${id}-${crypto.randomUUID()}.bmp`
    const pixels = await decode($,file.path,dir,raster)
    if (!await inSession($,token)) return
    const png = !graphics && !desktop ? undefined : await normalizedPng($,raster,token).catch(() => {
      if (live(token)) $.ui.log('Prompt Studio: PNG unavailable; using terminal pixels',{to:'debug'})
      return undefined
    })
    if (!await inSession($,token)) return
    if (png) views.set(id,png)
    thumbs.set(id,pixels)
    picture = { format:file.format, bytes:file.size, width:pixels.width, height:pixels.height, raster }
  } catch (error) {
    if (!await inSession($,token)) return
    failed.add(id)
    picture = { error:error instanceof Error ? error.message : String(error) }
  }
  try {
    if (!live(token)) return
    await update($,pictures,all => live(token) ? {...all,[id]:picture} : all)
  } catch {
    if (live(token)) {
      thumbs.delete(id); views.delete(id); failed.delete(id)
      pendingHistory.add(id)
      $.ui.log('Prompt Studio: could not publish image; will retry',{to:'debug'})
    }
    return
  }
  if (!live(token)) return
  const target = await read($,shown).catch(() => null)
  if (live(token) && target?.id === id && target.edge === 'window') {
    if (views.has(id)) void openWindow($,id).catch(() => undefined)
    else await change($,now => now?.id === id ? placeFor(id,now.target) : now).catch(() => {
      if (live(token)) $.ui.log('Prompt Studio: could not redraw image card',{to:'debug'})
    })
  }
}

async function previewFile ($: Engine, id: number, token: number) {
  const view = views.get(id)
  if (!live(token) || !view || !thumbs.has(id)) return
  const picture = (await read($,pictures))[id]
  if (!live(token) || !picture || 'error' in picture || `${picture.raster.slice(0,-4)}.png` !== view.name) return
  const dir = await childDirectory($,token,'prompt-studio')
  const file = dir && await readPng($,dir,view.name)
  return file?.base64 === view.base64 && live(token) ? file.path : undefined
}

/** 显式打开只交给特定图像查看器，从不使用文件关联或原附件路径。 */
export async function openImage ($: Engine, id: number) {
  const token = await renderedSession($)
  if (token === undefined) return
  if (!desktop) { $.ui.toast('Desktop viewer unavailable · use the Studio pane'); return }
  const file = await previewFile($,id,token).catch(() => undefined)
  if (!file) { if (live(token)) $.ui.toast('No verified preview for this image'); return }
  const system = desktop
  if (!await inSession($,token)) return
  if (system === 'macos') {
    const result = await $.process.run(['open','-a','Preview',file])
    if (result.exitCode !== 0 && live(token)) $.ui.toast('Could not open the image viewer')
    return
  }
  const command = await viewerCommand($,system,file,true)
  if (!await inSession($,token)) return
  if (!command) { $.ui.toast('Desktop viewer unavailable · use the Studio pane'); return }
  viewer?.close()
  void showViewer($,command,token).catch(() => {
    if (live(token)) $.ui.toast('Could not open the image viewer')
  })
}

async function showViewer ($: Engine, command: Command, token: number) {
  const stream = $.process.spawn(command)
  const active = {close: () => { void stream.return({code:null,signal:null}).catch(() => undefined) }}
  viewer = active
  let shown = false
  let output = ''
  try {
    for await (const {text} of stream) {
      if (viewer !== active || !live(token)) break
      if (!shown && output.length < 512) output += text
      if (/^shown$/m.test(output)) shown = true
    }
    if (viewer === active && !shown && live(token)) $.ui.toast('Could not open the image viewer')
  } finally {
    if (viewer === active) viewer = undefined
  }
}

/** The system whose program shows a card in a window of its own here, if any can. */
async function windowSystem ($: Engine): Promise<Platform | undefined> {
  // Under WSL the window is Windows', by the pointer: not WSLg's, which cannot tell where it is.
  if (await wslOf($)) return 'windows'
  const system = await platformOf($)
  if (system === 'macos' || system === 'windows') return system
  if (system !== 'linux' || !(await $.env.get('DISPLAY'))) return undefined
  const tk = await $.process.run(['python3', '-I', '-c', 'import tkinter']).catch(() => undefined)
  return tk?.exitCode === 0 ? 'linux' : undefined
}

/** The program that shows image `id` in a window of its own here, and what it is told. */
async function windowCommand ($: Engine, id: number, token: number): Promise<Command | undefined> {
  const file = await previewFile($,id,token).catch(() => undefined)
  if (!file) return
  return viewerCommand($,windowing,file,false)
}

async function viewerCommand ($: Engine, system: Platform | undefined, file: string, explicit: boolean): Promise<Command | undefined> {
  const env = { IMAGE_PREVIEW_FILE:file, IMAGE_PREVIEW_SIZE:String(WINDOW_SIZE), IMAGE_PREVIEW_LIFE:String(WINDOW_LIFE), ...(explicit && {IMAGE_PREVIEW_INTERACTIVE:'1'}) }
  if (system === 'macos') return { argv:['osascript','-l','JavaScript','-e',MACOS], env }
  if (system === 'windows') {
    if (explicit && await platformOf($) === 'windows') env.IMAGE_PREVIEW_FILE = file.replaceAll('/','\\')
    return crossing($,{ argv:powershell(WINDOWS), env })
  }
  if (system === 'linux') return { argv:['python3','-I','-c',LINUX], env }
}

/**
 * Shows image `id` in a window of its own till `closeWindow`. The program says `.` ten times a
 * second, so the loop wakes to see it was closed, and leaving the loop ends the program. One that
 * ends without having shown a window says the system shows none: the card goes back to the terminal.
 */
async function openWindow ($: Engine, id: number) {
  const token = generation
  if (!live(token) || window?.id === id && window.isOpen) return
  closeWindow()
  const opening = { id, isOpen: true }
  window = opening
  const command = await windowCommand($,id,token)
  let isShown = false
  let said = ''
  if (command && opening.isOpen && await inSession($,token) && opening.isOpen) {
    try {
      for await (const { text } of $.process.spawn(command)) {
        if (said.length < 2000) said += text
        if (/^shown$/m.test(text)) isShown = true
        if (!opening.isOpen) break
      }
    } catch (error) {
      said += error instanceof Error ? error.message : String(error)
    }
  }
  if (window === opening) window = undefined
  if (!live(token) || isShown || !opening.isOpen) return
  $.ui.log(`prompt-studio: no window (${said.replace(/\.\n/g, '').trim().slice(0, 300) || 'the program could not start'}); the terminal draws the cards`, { to: 'debug' })
  windowing = undefined
  await change($, now => (now?.edge === 'window' ? placeFor(now.id, now.target) : now))
}

function closeWindow () {
  if (window) window.isOpen = false
  window = undefined
}

function sourceOf (id: number): ImageSource | undefined {
  const png = graphics && views.get(id)?.base64
  return png ? {png} : undefined
}

/**
 * The picture of image `id` in a bordered card, as large as the bounds allow, its caption under it.
 * It floats over the transcript, which shows through any cell it leaves unwritten: every line is
 * written to the card's width, spaces and all.
 */
function card ({ Box, Image, Raster, Text }: Ui, all: Record<string, Picture>, id: number, bounds: Bounds, rasterOnly = false) {
  const label = `[Image #${id}]`
  const picture = all[id]
  const line = (text: string, width: number) => <Text dimColor wrap="truncate-end">{text.padEnd(width)}</Text>
  if (!picture || (!('error' in picture) && !thumbs.has(id))) return line(`${label} loading…`, bounds.columns)
  if ('error' in picture) return line(`${label} no preview: ${picture.error}`, bounds.columns)

  const { columns, rows } = fit(picture.width, picture.height, bounds.columns - CARD_COLUMNS, bounds.rows - CARD_ROWS)
  const source = rasterOnly ? undefined : sourceOf(id)
  const key = `${id}:${columns}x${rows}`
  let painted = cells.get(key)
  if (!source && painted === undefined) {
    painted = toCells(thumbs.get(id)!, columns, rows)
    cells.set(key, painted)
  }
  const caption = `${label} ${picture.format.toUpperCase()} · ${sizeOf(picture.bytes)}`
  // A picture narrower than its caption is centered, the rows beside it written blank.
  const width = Math.max(columns, Math.min(caption.length, bounds.columns - CARD_COLUMNS))
  const side = (n: number) => n > 0 && <Text>{Array.from({ length: rows }, () => ' '.repeat(n)).join('\n')}</Text>
  const left = Math.floor((width - columns) / 2)
  return (
    <Box key={`card-${id}`} flexDirection="column" borderStyle="round" borderDimColor flexShrink={0} width={width + CARD_COLUMNS}>
      <Box flexDirection="row">
        {side(left)}
        {source
          ? <Image key={`image-${id}`} source={source} columns={columns} rows={rows} alt={label} />
          : <Raster key={`image-${id}`} columns={columns} rows={rows} cells={painted!} />}
        {side(width - columns - left)}
      </Box>
      {line(caption, width)}
    </Box>
  )
}

export async function openableImages ($: Engine) {
  const token = await renderedSession($)
  if (token === undefined) return
  if (!desktop) return new Set<number>()
  const all = await read($,pictures)
  if (live(token)) return new Set(Object.entries(all).flatMap(([id,p]) => !('error' in p) && views.has(Number(id)) && thumbs.has(Number(id)) ? [Number(id)] : []))
}

// 不依赖对话行承载浮窗。附件面板总用像素栅格，不要求终端支持图片协议。
export async function inspectImage ($: Engine, ui: Ui, id: number, width: number, height: number) {
  const token = await renderedSession($)
  if (token === undefined) return
  const data = await read($, pictures)
  if (!live(token)) return
  return card(ui, data, id, { columns: Math.max(4,Math.min(96,width)), rows: Math.max(4,Math.min(22,height)) }, true)
}

const sameShown = (a: Shown | null, b: Shown | null) =>
  a === b || (a !== null && b !== null && a.id === b.id && a.target === b.target && a.host === b.host && a.rows === b.rows && a.edge === b.edge)

let changing = Promise.resolve()

/**
 * Opens, moves or closes (null) the card, one change at a time, each `next` handed the card the one
 * before left: the pointer leaving one chip and coming onto the next are two changes, in either
 * order. The row the card leaves and the one it joins draw again.
 */
function change ($: Engine, next: (now: Shown | null) => Shown | null) {
  const token = generation
  const run = changing.then(async () => {
    if (!live(token)) return
    const last = await read($, shown)
    if (!live(token)) return
    const to = next(last)
    movesShown = moves
    hasShown = to !== null
    if (sameShown(last, to)) return
    await update($, shown, current => live(token) ? to : current)
    if (!live(token)) return
    if (last?.host && last.host !== to?.host) await update($, memberOf(hosting, { requestId: last.host }), current => live(token) ? false : current)
    if (!live(token)) return
    if (to?.host && to.host !== last?.host) await update($, memberOf(hosting, { requestId: to.host }), current => live(token) ? true : current)
    if (!live(token)) return
    if (to?.edge === 'window') {
      if (window?.id !== to.id) closeWindow()
      if (thumbs.has(to.id)) void openWindow($,to.id).catch(() => undefined)
    } else closeWindow()
  })
  changing = run.catch(() => undefined)
  return run
}

/** Closes the card a chip of the band opened, if one did. */
const closeChipCard = (now: Shown | null) => (now && !isFromPrompt(now) ? null : now)

// 共用原来的图片浮窗、对话区卡片及其关闭逻辑。混合标签的点击另由原生按钮处理。
export async function hoverImage ($: Engine, id?: number) {
  if (await follow($) === undefined) return
  await change($, id === undefined ? closeChipCard : () => placeFor(id,`gallery/chip:${id}`))
}

// 空对话且没有桌面浮窗时，BesidePrompt 不接受 Raster，用同一份像素绘制小图。
export async function smallImage ($: Engine, {Box,Text}: Ui, id:number, width:number, height:number) {
  const token = await renderedSession($)
  if (token === undefined || await read($,shown)) return
  const picture = (await read($,pictures))[id]
  if (!live(token)) return
  const pixels = thumbs.get(id)
  if (picture && 'error' in picture) return <Text dimColor wrap="truncate-end">{picture.error}</Text>
  if (!pixels || !picture) return <Text dimColor>Loading image…</Text>
  const {columns,rows} = fit(pixels.width,pixels.height,Math.min(32,width),Math.min(9,height-1))
  const bytes = Uint8Array.fromBase64(toCells(pixels,columns,rows))
  const words = new Uint32Array(bytes.buffer,bytes.byteOffset,columns*rows*3)
  const color = (v:number) => v > 0xffffff ? undefined : `#${v.toString(16).padStart(6,'0')}`
  return <Box flexDirection="column">
    {Array.from({length:rows},(_,y) => <Box key={`r${y}`}>
      {Array.from({length:columns},(_,x) => {
        const i = (y*columns+x)*3
        return <Text color={color(words[i+1]!)} backgroundColor={color(words[i+2]!)}>{String.fromCharCode(words[i]!)}</Text>
      })}
    </Box>)}
    <Text dimColor wrap="truncate-end">{picture.format.toUpperCase()} · {sizeOf(picture.bytes)}</Text>
  </Box>
}

const isFromPrompt = (now: Shown) => /\/(sent|token):/.test(now.target)

/** Where the card a target opened goes: a target is `<site>/<chip key>`, the site a sent prompt's for its chips. */
const placeFor = (id: number, target: string) => placeOf(id, target, /\/chip:/.test(target) ? undefined : target.slice(0, target.indexOf('/')))

/**
 * Asks whether the terminal draws the picture of the card just drawn under `requestId`: sent to
 * it again, the surface takes it, or says the Image draws its `alt` there. A terminal that cannot
 * read the file (one in a sandbox, with a /tmp of its own, as Ghostty in a Flatpak) or that draws
 * no picture at all steps down, till it draws one. Asked once a session, one card at a time.
 */
async function check ($: Engine, requestId: string, id: number) {
  const token = generation
  if (!live(token) || isDrawing || isChecking || !graphics) return
  isChecking = true
  try {
    for (let tries = 0; tries < CHECK_TRIES; tries++) {
      // The card is there once its drawing is.
      await $.clock.sleep(CHECK_MS)
      const [now, all] = await Promise.all([read($, shown), read($, pictures)])
      if (!await inSession($,token)) return
      const picture = all[id]
      const source = now?.id === id && now.edge !== 'window' && picture && !('error' in picture) ? sourceOf(id) : undefined
      if (!source) return
      const { deny } = await $.ui.blit({ requestId, key: `image-${id}`, source })
      if (!live(token)) return
      if (deny === undefined) {
        isDrawing = true
        return
      }
      // 终端尚未完成绘制时重试。
      if (!/\balt\b/.test(deny)) continue
      $.ui.log(`prompt-studio: the terminal does not draw the PNG bytes (${deny.slice(0, 300)})`, { to: 'debug' })
      await stepDown($,token)
      tries = 0
    }
  } finally {
    if (live(token)) isChecking = false
  }
}

/** 图形协议不可用时，改用桌面浮窗或终端色块。 */
async function stepDown ($: Engine, token: number) {
  if (!live(token)) return
  graphics = false
  $.ui.invalidate('ui.render')
  await change($, now => (now && now.edge !== 'window' ? placeFor(now.id, now.target) : now))
}

/** Notes a transcript row, and which of its rows show: before anything is awaited, so in the transcript's order. */
function note (e: Row) {
  if (e.viewport && e.viewport.rows !== screenRows) {
    screenRows = e.viewport.rows
    moves++
  }
  const onScreen = e.props.onScreen
  const row = rows.get(e.requestId)
  if (!row) {
    rows.set(e.requestId, { component: e.component, seen: seenRows++, isBatch: isBatching, onScreen })
    moves++
  } else if (row.onScreen?.first !== onScreen?.first || row.onScreen?.last !== onScreen?.last || row.onScreen?.of !== onScreen?.of) {
    row.onScreen = onScreen
    moves++
  }
}

/**
 * The rows in the transcript's order, as best known. A row drawn as it came is in place. The batch
 * a start or a reload draws comes in two runs, the sent prompts apart from the rest (each run in
 * order): each prompt is put back at the start of a turn, the row after a turn's duration line,
 * the newest prompt at the newest turn.
 */
function transcriptOrder () {
  if (cachedOrder && cachedOrderSeen === seenRows) return cachedOrder
  const bySeen = (a: [string, Noted], b: [string, Noted]) => a[1].seen - b[1].seen
  const batch = [...rows].filter(([, row]) => row.isBatch).sort(bySeen)
  const notices = batch.filter(([, row]) => row.component === 'InfoNotice')
  const prompts = batch.filter(([, row]) => row.component === 'UserMessage')
  const others = batch.filter(([, row]) => row.component !== 'InfoNotice' && row.component !== 'UserMessage')
  const starts = [0, ...others.flatMap(([, row], i) => (row.component === 'TurnDuration' && i + 1 < others.length ? [i + 1] : []))]
  const before = new Map<number, string[]>()
  prompts.forEach(([id], i) => {
    const at = starts[Math.max(0, starts.length - (prompts.length - i))]!
    before.set(at, [...(before.get(at) ?? []), id])
  })
  const ordered = [...notices.map(([id]) => id), ...others.flatMap(([id], i) => [...(before.get(i) ?? []), id])]
  if (others.length === 0) ordered.push(...prompts.map(([id]) => id))
  const order = new Map(ordered.map((id, i) => [id, i]))
  for (const [id, row] of rows) if (!row.isBatch) order.set(id, ordered.length + row.seen)
  cachedOrder = order
  cachedOrderSeen = seenRows
  return order
}

/**
 * Where the card of image `id` floats, from what the transcript's rows said of themselves; it never
 * covers the chip that opened it, and covers only rows drawn before the one it stands on (a row drawn
 * after paints over it).
 *
 * From the band's chip: over the rows above the end of the lowest row on screen; in a window
 * when too few rows show, or no hover card if a window is unavailable. From the list under a sent prompt (`prompt`, its requestId): over
 * the rows above the prompt, or over those under its list, whichever holds more; none where neither
 * holds a card. The rows counted are the rows the mod knows of, so a count is never too high.
 */
function placeOf (id: number, target: string, prompt?: string): Shown | null {
  const inWindow: Shown | null = windowing && !failed.has(id) && (!thumbs.has(id) || views.has(id)) ? { id, target, host: null, rows: 0, edge: 'window' } : null
  if (!graphics && inWindow) return inWindow
  const order = transcriptOrder()
  const showing = [...rows]
    .filter(([, row]) => !!row.onScreen)
    .map(([id, row]) => [id, { order: order.get(id)!, onScreen: row.onScreen! }] as const)
  // A row first drawn late (as one scrolled into view) still has its place where it is cut: the row
  // cut at the top is the first on screen, the one cut at the foot the last.
  const placeOn = ({ order, onScreen }: { order: number; onScreen: OnScreen }) =>
    onScreen.first > 0 ? -Infinity : onScreen.last < onScreen.of - 1 ? Infinity : order
  showing.sort((a, b) => placeOn(a[1]) - placeOn(b[1]) || a[1].order - b[1].order)
  const room = screenRows - BOTTOM_ROWS
  const lowest = showing.at(-1)
  const top = showing[0]?.[1]
  // A row off the screen, or the first on it cut, is a transcript that fills the screen.
  const isFull = top !== undefined && (top.onScreen.first > 0 || [...rows.values()].some(row => row.onScreen === null))
  const count = (list: typeof showing) => list.reduce((sum, [, row]) => sum + row.onScreen.last - row.onScreen.first + 1, 0)

  if (prompt === undefined) {
    // One row kept free: the count of the rows above is a guess.
    const above = !lowest ? 0 : (isFull ? room : Math.min(room, HEADER_ROWS + count(showing))) - 1
    return above >= MIN_FLOAT_ROWS
      ? { id, target, host: lowest![0], rows: above, edge: 'last' }
      : inWindow
  }
  const at = showing.findIndex(([requestId]) => requestId === prompt)
  if (at === -1) return null
  const message = showing[at]![1].onScreen
  // Above: the rows before it that show, the logo's in a short transcript, and its own blank first row.
  const above = message.first > 0 ? 0 : Math.min(room, count(showing.slice(0, at)) + (isFull ? 0 : HEADER_ROWS) + 1)
  // Under: the rows after it, between its list and the foot of the lowest.
  const under = Math.min(room, count(showing.slice(at + 1)))
  if (Math.max(above, under) < MIN_CARD_ROWS) return null
  return above >= under
    ? { id, target, host: prompt, rows: above, edge: 'first' }
    : { id, target, host: lowest![0], rows: under, edge: 'last' }
}

/**
 * Keeps the open card in step with the transcript. A sent prompt's list moves with it, and a chip
 * that moves from under a resting pointer says nothing: its card closes when anything moves (a move
 * of the pointer opens it again). The band's chips stay put: their card follows the lowest row.
 */
async function settle ($: Engine) {
  if (seenRows === seenAtLastLook) isBatching = false
  seenAtLastLook = seenRows
  if (!hasShown || moves === movesShown) return
  await change($, now => !now ? null : !isFromPrompt(now) ? placeFor(now.id, now.target) : moves === movesShown ? now : null)
}

/** A transcript row, drawn with the open card where it holds it: out of the flow, so it moves nothing. */
async function float ($: Engine, e: Row, drawn: RenderElement, overlays: RenderElement[] = []) {
  const token = generation
  const now = (await read($, memberOf(hosting, e))) ? await read($, shown) : null
  if (!live(token)) return drawn
  const onScreen = e.props.onScreen
  const isHost = now !== null && now.host === e.requestId && !!onScreen
  if (!isHost && overlays.length === 0) return drawn
  const ui = $.ui.resolve(e)
  const { Box } = ui
  let floating: RenderElement | undefined
  if (isHost) {
    const bounds = { columns: Math.max(8, Math.min(MAX_COLUMNS, (e.viewport?.columns ?? 80) - 4)), rows: Math.min(MAX_ROWS, now.rows) }
    // On the last row of this one that shows (the rest are past the screen's edge), or ending on
    // its first, the blank row above a message.
    const bottom = now.edge === 'last' ? onScreen.of - 1 - onScreen.last : onScreen.of - 1
    const all = await read($, pictures)
    if (!live(token)) return drawn
    floating = (
      <Box key={`float-${now.id}`} position="absolute" bottom={bottom} left={0}>
        {card(ui, all, now.id, bounds)}
      </Box>
    )
    void check($, e.requestId, now.id).catch(() => undefined)
  }
  return (
    <Box flexDirection="column">
      {drawn}
      {overlays}
      {floating}
    </Box>
  )
}

/** Keeps the band's list of the draft's images in step with the prompt box. */
async function track ($: Engine, text: string, token: number) {
  if (!await inSession($,token)) return
  const ids = idsIn(text)
  if (!sameIds(ids, draftIds)) {
    // 同号标签从草稿消失后再出现，允许重新验证曾经缺失或失败的图片。
    // 不对仍在草稿里的失败项每半秒重复转码。
    const previous = new Set(draftIds)
    for (const id of ids) if (!previous.has(id)) failed.delete(id)
    draftIds = ids
    await update($, draft, current => live(token) ? ids : current)
    if (live(token) && hasShown) await change($, closeChipCard)
  }
  if (live(token)) for (const id of ids) void load($, id)
}

export async function trackEdit ($: Engine, text: string) {
  const token = await renderedSession($)
  if (token === undefined) return
  if (hasShown) await change($,closeChipCard)
  await track($,text,token)
}

export async function startImages ($: Engine, interactive: boolean, options: Parameters<Register>[1]) {
    const before = generation
    const [program, term, kittyWindow, forceImages, sshConnection, sshTty] = await Promise.all([
      $.env.get('TERM_PROGRAM'),
      $.env.get('TERM'),
      $.env.get('KITTY_WINDOW_ID'),
      $.env.get('CLAUDE_CODE_FORCE_TERMINAL_IMAGES'),
      $.env.get('SSH_CONNECTION'),
      $.env.get('SSH_TTY')
    ])
    if (before !== generation) return {text:'',cursor:0}
    const isNative = program === 'ghostty' || term === 'xterm-ghostty' || term === 'xterm-kitty' || kittyWindow !== undefined
    const isForced = /^(1|true|yes|on)$/i.test(forceImages ?? '')
    graphics = isNative || isForced
    isDrawing = false
    // Where the terminal cannot draw the picture itself, a card opens in a window of its own, by
    // the pointer, on the desktop the session runs on: not over SSH, where that is another machine's.
    const remote = sshConnection !== undefined || sshTty !== undefined
    const viewerSystem = interactive && !remote ? await windowSystem($) : undefined
    if (before !== generation) return {text:'',cursor:0}
    desktop = viewerSystem
    windowing = options.window !== false ? desktop : undefined
    // A reload starts with an empty cache: read again what is in the box.
    const token = await follow($)
    const box = await $.prompt.read()
    if (token !== undefined) await track($,box.text,token)
    return box
}

export function endImages (id?: string) { endedId = id; invalidateImages() }
export async function sentImages ($: Engine, text: string) {
    const token = await follow($)
    if (token === undefined) return
    draftIds = []
    await update($, draft, current => live(token) ? [] : current)
    if (!live(token)) return
    await change($, () => null)
    if (live(token)) for (const id of idsIn(text)) void load($, id)
}
export async function syncImages ($: Engine, text: string) {
  const token = await follow($)
  if (token === undefined) return
  await track($,text,token)
  if (!live(token)) return
  // 绘制只登记需求，转码与状态发布由非绘制轮询执行；优先当前草稿。
  for (const id of pendingHistory) {
    if (loading.size >= 2) break
    pendingHistory.delete(id)
    void load($,id)
  }
  await settle($)
}
export async function sizeImages ($: Engine, rows?: number) {
  if (rows) screenRows = rows
  await read($,draft)
}
export function imageHooks (on: Parameters<Register>[0]) {
  // A chip says when the pointer comes onto it (or moves on it) and when it leaves: its card opens
  // and closes. Clicked, it opens the image in the system's viewer.
  on('ui.message', async ($, e, next) => {
    const received = generation
    const result = await next(e)
    if (received !== generation) return result
    const chip = /^(chip|sent|token):(\d+)(?::\d+)?$/.exec(e.element)
    if (!chip || await renderedSession($) === undefined || received !== generation) return result
    const target = `${e.requestId}/${e.element}`
    const data = e.data as { isOver?: unknown; isClicked?: unknown } | null
    // Clicked, the image opens in its viewer, over which a card left open would stand.
    if (data?.isClicked === true) {
      void openImage($, Number(chip[2])).catch(() => $.ui.toast('Could not open the image viewer'))
      await change($, () => null)
      return result
    }
    const isOver = data?.isOver === true
    await change($, now => (!isOver ? (now?.target === target ? null : now) : now?.target === target ? now : placeFor(Number(chip[2]), target)))
    return result
  })

  // Every transcript row is noted in one hook, so rows drawn again together (as after a reload) are
  // noted in the transcript's order. A sent prompt: under it the engine lists its images, `⎿ [Image #N]`
  // a row; each gets a chip of its own over it, unpainted, so the engine's row shows as it was and
  // the pointer on it opens the card.
  on('ui.render', { component: ['UserMessage', 'AssistantMessage', 'ToolUse', 'ToolResult', 'ToolGroup', 'CommandOutput', 'TurnDuration', 'InfoNotice'] }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.viewport?.isFullscreen === false) return next(e)
    const token = await renderedSession($)
    if (token === undefined) return next(e)
    note(e)
    if (e.component !== 'UserMessage') return float($, e, await next(e))
    const ids = e.props.origin.kind === 'composer' ? idsIn(e.props.text) : []
    if (ids.length === 0) return float($, e, await next(e))
    const all = await read($, pictures)
    if (!live(token)) return next(e)
    for (const id of ids) if (!all[id]) pendingHistory.add(id)
    const drawn = await next(e)
    if (!live(token)) return drawn
    // The engine lists the images it was sent, in the order pasted: each one stored, read or not.
    const listed = ids.filter(id => { const picture = all[id]; return picture && !('error' in picture && picture.error === NOT_STORED) })
    listed.sort((a, b) => a - b)
    const { Box, Client } = $.ui.resolve(e)
    const overlays: RenderElement[] = []
    listed.forEach((id, i) => {
      if ('error' in all[id]!) return
      overlays.push(
        <Box key={`listed-${id}`} position="absolute" bottom={-1 - i} left={LISTED_AT}>
          <Client key={`sent:${id}`} module="./chip.tsx" width={`[Image #${id}]`.length} height={1} />
        </Box>
      )
    })
    // The rows the engine lists the images in take the pointer but not a click, which stays the
    // engine's: a click opens an image from its `[Image #N]` in the prompt's first line, where the
    // place of each can be told (before the line wraps, after text one cell a character).
    const line = e.props.text.split('\n')[0]!
    const width = (e.viewport?.columns ?? 80) - 1
    const placed = new Set<number>()
    for (const {id,start,label} of imageBlocks(line)) {
      const at = PROMPT_AT + start
      const picture = all[id]
      if (placed.has(id) || !picture || 'error' in picture || at + label.length > width || !/^[\u0020-\u02ff]*$/.test(line.slice(0,start))) continue
      placed.add(id)
      overlays.push(
        <Box key={`token-${id}`} position="absolute" top={1} left={at}>
          <Client key={`token:${id}`} module="./chip.tsx" width={label.length} height={1} />
        </Box>
      )
    }
    return float($, e, drawn, overlays)
  })

  // Marketplace load order is not layout order. Move only our row, leaving other mods in place.
}
