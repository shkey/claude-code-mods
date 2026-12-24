import { atom, read, update } from 'claude-code'
import type { Register, EngineInterface, Timer } from 'claude-code'
import type { Display, Card } from '../types'
import { defaultModel, demo, excerpt, fit, instructions, languageSample, languageTag, longDemo, parseCard, preview, schema, usageCounters } from './core'

const help = '/compass demo [long] | manual | on | off | stats | limit 20 | count 3 | model haiku | lang auto | hide'

const display = atom({ plugin: 'turn-compass', key: 'display' } as const, null as Display | null)
const show = ($: EngineInterface, card: Card, demo = false) =>
  update($, display, () => ({ card, demo, offset: 0, expanded: false }))

function clear($: EngineInterface, cancel: () => void) {
  cancel()
  return update($, display, () => null)
}

export const register: Register = (on, options) => {
  let mode = options.enabled === true ? 'on' : 'off'
  let requestLimit = /^[1-9]\d{0,2}$/.test(String(options.requestLimit)) ? Number(options.requestLimit) : 20
  const stats = usageCounters()
  let generate: (() => Promise<void>) | undefined
  let count = /^[1-9]$/.test(String(options.count)) ? Number(options.count) : 3
  let model = String(options.model || '').trim() || defaultModel
  let language = languageTag.test(String(options.language ?? '')) ? String(options.language) : 'auto'
  let samples: string[] = []
  function forget() {
    previous = ''
    samples = []
  }
  let terminal = false
  let turn: { id: string; question: string } | undefined
  let previous = ''
  let pending: Timer | undefined
  let controller: AbortController | undefined
  let generation = 0
  let filling = false

  function cancel() {
    generation++
    pending?.cancel()
    controller?.abort()
    pending = controller = undefined
    turn = undefined
    generate = undefined
  }

  on('session.start', async ($, e, next) => {
    terminal = e.isInteractive && e.surface === 'terminal'
    forget()
    await clear($, cancel)
    if (terminal) await $.command.register({ name: 'compass', description: '回顾与下一步 · ' + help })
    return next(e)
  })
  on('session.load', async ($, e, next) => {
    const result = await next(e)
    if (result.id) {
      forget()
      await clear($, cancel)
    }
    return result
  })
  on('session.end', async ($, e, next) => {
    forget()
    await clear($, cancel)
    return next(e)
  })

  on('command.run', { command: 'compass' }, async ($, e) => {
    const arg = e.args.trim()
    if (arg === 'demo' || arg === 'demo long') {
      await clear($, cancel)
      const example = arg === 'demo' ? demo : longDemo
      await show($, { ...example, choices: example.choices.slice(0, count) }, true)
      return {}
    }
    if (arg === 'hide') { await clear($, cancel); return {} }
    if (arg === 'stats') {
      return { text: `本次加载 · 调用 ${stats.attempts}/${requestLimit} · 返回 ${stats.reports} 次 · 最近请求 ${stats.reports ? stats.lastMs + ' ms' : '—'}\n已报告 token：输入 ${stats.input} · 输出 ${stats.output} · 缓存读 ${stats.reads} · 写 ${stats.writes}（非账单）` }
    }
    if (/^limit [1-9]\d{0,2}$/.test(arg)) {
      requestLimit = Number(arg.slice(6))
    } else if (arg === 'off' || arg === 'on' || arg === 'manual') {
      mode = arg
      forget()
      await clear($, cancel)
    } else if (/^count [1-9]$/.test(arg)) {
      count = Number(arg.slice(6))
    } else if (/^model [\w.:/\[\]-]{1,160}$/.test(arg)) {
      await clear($, cancel)
      forget()
      model = arg === 'model haiku' ? defaultModel : arg.slice(6)
    } else if (arg.startsWith('lang ') && languageTag.test(arg.slice(5))) {
      language = arg.slice(5)
      forget()
      await clear($, cancel)
    } else if (arg) {
      return { text: '用法：' + help }
    }
    const status = mode === 'on' ? '自动（额外消耗额度）' : mode === 'manual' ? '按需（点击才请求模型）' : '已关'
    return { text: `回顾${status} · ${model} · 语言 ${language} · 最多 ${count} 项 · 调用 ${stats.attempts}/${requestLimit}\n${help}` }
  })

  on('turn.start', async ($, e, next) => {
    if (terminal && !e.agentId) {
      await clear($, cancel)
      if (mode !== 'off' && e.text.trim()) turn = { id: e.turnId, question: excerpt(e.text, 480) }
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId || !turn || turn.id !== e.turnId) return result
    const { question } = turn
    turn = undefined
    if (mode === 'off' || e.isAborted || e.reason !== 'answer' || !question) return result
    const languageHints = language === 'auto' ? samples : undefined
    if (language === 'auto') {
      const sample = languageSample(question)
      if (sample) samples = [...samples.slice(-1), sample]
    }
    const answer = excerpt(result.text, 1440)
    if (!answer || /^(好的?|收到|谢谢|不客气|明白了?|ok|thanks)[。！.!]*$/i.test(answer)) return result

    const token = generation
    const notify = (notice: string) => update($, display, () => ({ notice }))
    const run = async () => {
      if (generation !== token || !generate) return
      generate = undefined
      const request = new AbortController()
      controller = request
      try {
        if (mode === 'on' && (await $.prompt.read()).text) return
        if (generation !== token) return
        if (stats.attempts >= requestLimit) {
          await notify('回顾次数已用完 · /compass stats')
          return
        }
        await notify('正在整理回顾…')
        const target = model === 'session' ? await $.session.model() : model
        const limit = count
        const started = await $.clock.now()
        if (generation !== token) return
        stats.attempts++
        const r = await $.model.complete({
          model: target, system: instructions(limit), schema,
          prompt: JSON.stringify({ language, languageHints, previous: excerpt(previous, 96), question, answer }),
          effort: 'low', maxTokens: 160 + limit * 80, timeoutMs: 12000,
        }, { signal: request.signal })
        // 迟到和失败的调用也可能计费；只统计引擎报告的值，不存原文。
        stats.lastMs = (await $.clock.now()) - started
        stats.reports++
        stats.input += r.usage.input_tokens
        stats.output += r.usage.output_tokens
        stats.reads += r.usage.cache_read_input_tokens
        stats.writes += r.usage.cache_creation_input_tokens
        if (generation !== token) return
        if (!r.isAnswered) {
          await notify(`回顾失败：${r.reason}，请检查 /compass 配置`)
          return
        }
        const card = parseCard(r.text, limit)
        if (!card) { await notify('回顾格式无效，请检查回顾模型'); return }
        previous = card.recap
        await show($, card)
      } catch {
        if (generation === token) await notify('回顾请求异常，请检查 /compass 配置')
      }
    }
    generate = run
    if (mode === 'manual') await update($, display, () => ({ notice: '生成回顾与下一步', manual: true }))
    else pending = $.clock.after(150, run)
    return result
  })

  // 只移动自己的行，保留其他插件的顺序及内容。
  on('ui.render', { component: 'AbovePromptList' }, ($, e, next) => {
    const rows = e.props.rows
    const own = rows.find(row => row.plugin === 'turn-compass')
    if (!own || e.props.hasSurvey || rows.length < 2) return next(e)
    // 小窗与多行状态栏共用滚动区时，不强制滚动用户的视口。
    const compact = e.props.maxRows < 9 || (e.props.bodyColumns < 72 && e.props.maxRows < 15)
    if (own === rows[compact ? 0 : rows.length - 1]) return next(e)
    const rest = rows.filter(row => row !== own)
    return next({ ...e, props: { ...e.props, rows: compact ? [own, ...rest] : [...rest, own] } })
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.hasSurvey || e.props.isWorking || e.props.view.agentId) return next(e)
    const token = generation
    const state = await read($, display)
    if (!state || token !== generation) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const close = <Button key="dismiss" plain label="×" onPress={async () => { if (generation === token) await clear($, cancel) }} />
    if ('notice' in state) return <Box gap="sm">
      {state.manual ? <Button key="generate" plain onPress={async () => {
        if (token === generation) await generate?.()
      }}><Text color="suggestion">▏{state.notice} ›</Text></Button> : <Text color="suggestion" wrap="truncate">▏{state.notice}</Text>}
      {close}
    </Box>

    const { card, expanded } = state
    const cols = e.props.bodyColumns
    const long = expanded && card.choices.some(text => text.includes('\n') || fit(text, cols - 4) !== text)
    const page = long ? 1 : Math.min(card.choices.length, Math.max(1, Math.floor((cols - 6) / 22)))
    const offset = Math.floor(state.offset / page) * page
    const more = page < card.choices.length
    const visible = card.choices.slice(offset, offset + page)
    const width = Math.floor((cols - (more ? 8 : 0) + 1) / visible.length) - 1
    const change = async (fields: Partial<typeof state>) => {
      if (generation === token) await update($, display, () => ({ ...state, ...fields }))
    }
    const pick = async (prompt: string) => {
      if (filling || generation !== token) return
      filling = true
      try {
        const draft = await $.prompt.read()
        if (generation !== token) return
        if (draft.text) { $.ui.toast('已保留草稿，请清空后再选'); return }
        const result = await $.prompt.fill({ text: prompt, mode: 'insert' })
        if (!result.isFilled) $.ui.toast('暂时无法填入，请回到输入框后再试')
        else if (generation === token) await clear($, cancel)
      } finally { filling = false }
    }
    return <Box flexDirection="column">
      <Box gap="sm">
        <Button key="expand" plain onPress={() => change({ expanded: !expanded })}>
          <Text color="merged" bold>▏{state.demo ? '示例' : '回顾'}{expanded ? ' −' : ' +'}</Text>
        </Button>
        <Box width={Math.max(6, cols - 11)}><Text color="suggestion" wrap={expanded ? 'wrap' : 'truncate'}>{expanded ? card.recap : preview(card.recap)}</Text></Box>
        {close}
      </Box>
      <Box gap="sm" flexDirection={expanded ? 'column' : 'row'}>
        {visible.map((prompt, i) =>
          <Box key={'choice-' + i} width={expanded ? cols : width} hover={{ scope: 'preview-' + i }}>
            <Button key={'pick-' + (offset + i)} plain onPress={() => pick(prompt)}>
              {expanded ? <Box width={cols - 2}>
                <Text color="success">› </Text><Box width={cols - 4}><Text wrap="wrap">{prompt}</Text></Box>
              </Box> : <Text><Text color="success">› </Text>{fit(preview(prompt), width - 2)}</Text>}
            </Button>
          </Box>)}
        {more ? <Button key="more" plain label={'› ' + (1 + offset / page) + '/' + Math.ceil(card.choices.length / page)}
          onPress={() => change({ offset: offset + page >= card.choices.length ? 0 : offset + page })} /> : null}
      </Box>
      {!expanded ? visible.map((prompt, i) =>
        <Box key={'preview-' + i} position="absolute" top={0} left={8} width={Math.max(1, cols - 11)} height={1}
          display="none" hover={{ scope: 'preview-' + i, display: 'flex' }} backgroundColor="#25344b">
          <Text color="#bce7ff" wrap="truncate">{preview(prompt)}</Text>
        </Box>) : null}
    </Box>
  })
}
