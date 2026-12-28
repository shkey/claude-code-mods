import type { EngineInterface as Engine, Register } from 'claude-code'
import { endImages, imageHooks, sentImages, sizeImages, startImages, syncImages } from './images'
import { studio, band, observe, reset } from './studio'

type Lifecycle = { epoch:number; poll?:{cancel():void}; enabled:boolean; terminal:boolean; interactive:boolean; ended?:string }

function restartPoll ($: Engine, state: Lifecycle, token: number) {
  if (!state.enabled || !state.interactive) return
  let busy = false
  state.poll = $.clock.every(500, () => {
    if (busy || state.epoch !== token) return
    busy = true
    void (async () => {
      const id = await $.session.id()
      if (!id || id === state.ended || state.epoch !== token) return
      const current = await $.prompt.read()
      if (await $.session.id() !== id || state.epoch !== token) return
      observe($,current.text)
      await syncImages($,current.text)
    })().catch(() => {
      if (state.epoch === token) $.ui.log('Prompt Studio: image refresh failed',{to:'debug'})
    }).finally(() => { busy = false })
  })
}

async function attach ($: Engine, state: Lifecycle, token: number, options: Parameters<Register>[1]) {
  if (!state.terminal || state.epoch !== token) return
  const box = state.enabled ? await startImages($,state.interactive,options) : await $.prompt.read()
  if (state.epoch !== token) return
  observe($,box.text)
  restartPoll($,state,token)
}

export const register: Register = (on, options) => {
  const enabled = options.imagePreview !== false
  const state: Lifecycle = {epoch:0,enabled,terminal:false,interactive:false}
  studio(on, options)
  if (enabled) imageHooks(on)
  on('session.start', async ($, e, next) => {
    reset()
    state.poll?.cancel()
    state.ended = undefined
    endImages()
    const token = ++state.epoch
    state.terminal = e.surface === 'terminal'
    state.interactive = state.terminal && e.isInteractive
    await $.command.register({ name: 'studio', description: 'Edit a draft or inspect attachments. Ctrl+X S selects, Ctrl+X E edits.' })
    const result = await next(e)
    await attach($,state,token,options)
    return result
  })
  on('session.load', async ($, e, next) => {
    const result = await next(e)
    if (!result.id || await $.session.id() !== result.id) return result
    const token = ++state.epoch
    state.poll?.cancel()
    state.ended = undefined
    endImages()
    reset()
    await attach($,state,token,options)
    return result
  })
  on('session.end', ($, e, next) => {
    const token = ++state.epoch
    state.poll?.cancel()
    state.ended = e.sessionId
    reset()
    endImages(e.sessionId)
    // 进程继续运行时只轮询新 ID；若收到 load 或 start，新的绑定会取消此轮询。
    if (e.reason === 'clear' || e.reason === 'resume') restartPoll($,state,token)
    return next(e)
  })
  on('prompt.submit', async ($, e, next) => {
    const token = state.epoch
    const result = await next(e)
    if (state.epoch !== token || e.origin.kind !== 'composer') return result
    reset()
    if (enabled) await sentImages($, e.text)
    return result
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePromptList' }, ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const rows = [...e.props.rows]
    const image = rows.findIndex(row => row.plugin === 'prompt-studio')
    const status = rows.findIndex(row => row.plugin === 'status-band')
    if (status < 0 || image <= status) return next(e)
    rows.splice(status, 0, rows.splice(image, 1)[0]!)
    return next({ ...e, props: { ...e.props, rows } })
  })

  on('ui.render', { component: 'AbovePrompt', surface:'terminal' }, async ($,e,next) => {
    if (e.surface !== 'terminal' || e.props.hasSurvey || e.viewport?.isFullscreen === false) return next(e)
    if (enabled) await sizeImages($,e.viewport?.rows)
    return band($,e,await next(e))
  })
}
