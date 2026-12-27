import type { Register } from 'claude-code'
import { endImages, imageHooks, sentImages, sizeImages, startImages, syncImages } from './images'
import { studio, band, observe, reset } from './studio'

export const register: Register = (on, options) => {
  const enabled = options.imagePreview !== false
  let poll: { cancel(): void } | undefined
  let epoch = 0
  studio(on, options)
  if (enabled) imageHooks(on)
  on('session.start', async ($, e, next) => {
    reset()
    poll?.cancel()
    const token = ++epoch
    await $.command.register({ name: 'studio', description: 'Edit a draft or inspect attachments. Ctrl+X S selects, Ctrl+X E edits.' })
    const result = await next(e)
    if (e.surface !== 'terminal') return result
    const box = enabled ? await startImages($, e.isInteractive, options) : await $.prompt.read()
    observe($, box.text)
    if (enabled && e.isInteractive) {
      // 某些宿主的图片粘贴不经过 prompt.edit。只保留一个轮询器。
      let busy = false
      poll = $.clock.every(500, () => {
        if (busy || epoch !== token) return
        busy = true
        void $.prompt.read().then(current => {
          if (epoch !== token) return
          observe($, current.text)
          return syncImages($, current.text)
        }).catch(() => {
          if (epoch === token) $.ui.log('Prompt Studio: image refresh failed', { to: 'debug' })
        }).finally(() => { busy = false })
      })
    }
    return result
  })
  on('session.end', ($, e, next) => {
    ++epoch
    poll?.cancel()
    reset()
    endImages()
    return next(e)
  })
  on('prompt.submit', async ($, e, next) => {
    const result = await next(e)
    if (e.origin.kind !== 'composer') return result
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
