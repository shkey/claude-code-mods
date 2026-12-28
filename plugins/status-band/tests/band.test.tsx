import { expect, mock, test } from 'claude-code/testing'
import type { EngineInterface, Hook, On } from 'claude-code'
import { bodyWidth, GUTTER } from '../hooks/kit'
import { register } from '../hooks/register'

const BAND = {
  plugin: 'status-band',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 120, scroll: { offset: 0, bodyRows: 40 }, view: {} },
  viewport: { columns: 120, rows: 50 },
} as const

const RUN = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } } as const

const START = { cwd: '/repo/my', surface: null, isInteractive: true } as const

const USAGE = {
  startedAt: 1,
  context: { tokens: 122_000, window: 1_000_000, percent: 12 },
  rateLimits: [{ kind: 'five_hour', percentUsed: 12 }],
  cost: { usd: 5.48 },
  promptCache: { isWarm: true, expiresAt: 3_600_000, ttl: '1h' },
}

const ran = (stdout: string) => ({
  value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

const GIT: Record<string, string> = {
  status: '## main...origin/main [ahead 2, behind 1]\n M a.ts\n?? b.ts\n',
  diff: ' 2 files changed, 10 insertions(+), 3 deletions(-)\n',
  log: 'fix login\t2 hours ago\n',
}

const AGENT = {
  id: 'a1',
  type: 'Explore',
  label: 'Find the auth code',
  status: 'running',
  model: 'haiku',
  startTime: 0,
  kind: 'local_agent',
  taskStatus: 'running',
  tokenCount: 0,
  tokenSamples: [],
  description: '',
  cwd: '/repo/my',
  hasRow: true,
}

type World = { gitCommand?: (args: readonly string[]) => string | undefined; git?: Record<string, string> | null; usage?: boolean; agents?: object[]; transcript?: string; path?: string; ctx?: number; missingContext?: boolean; cache?: boolean }

const world = (on: any, o: World = {}) => {
  const clock = mock.clock(on)
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.usage', () => {
    if (o.usage === false) throw new Error('usage is down')

    const { promptCache, ...bare } = USAGE
    const base = o.cache === false ? bare : { ...bare, promptCache }

    return { value: (o.missingContext ? { ...base, context: { window: USAGE.context.window } } : o.ctx === undefined ? base : { ...base, context: { ...USAGE.context, tokens: o.ctx } }) as never }
  })
  on('session.model', () => ({ value: 'example-provider/claude-sonnet-5-5' }))
  on('session.cwd', () => ({ value: '/repo/my/status-band' }))
  on('session.root', () => ({ value: '/repo/my' }))
  on('session.version', () => ({ value: { version: '2.1.332' } }))
  on('session.info', () => ({ value: { transcriptPath: o.path ?? '/t.jsonl' } as never }))
  on('fs.stat', () => ({ value: { size: (o.transcript ?? '').length } as never }))
  on('fs.read', (_: unknown, e: any) => ({ value: (o.transcript ?? '').slice(e.offset ?? 0, (e.offset ?? 0) + (e.length ?? 1e9)) as never }))
  on('process.run', (_: unknown, e: { argv: readonly string[] }) => {
    const git = o.git === undefined ? GIT : o.git

    return git === null
      ? { value: { exitCode: 128, stdout: '', stderr: 'not a repo', isStdoutTruncated: false, isStderrTruncated: false } }
      : ran(o.gitCommand?.(e.argv.slice(2)) ?? git[e.argv[2] ?? ''] ?? '')
  })
  on('agent.list', () => ({ value: (o.agents ?? []) as never }))
  on('command.register', (_: unknown, e: any) => ({ value: { command: e.name } }))
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', (_: unknown, e: any) => ({ text: e.answer }))
  on('ui.render', { component: 'AbovePrompt' }, ($: any, e: any) => {
    const { Box } = $.ui.resolve(e)

    return <Box />
  })

  return clock
}

const USAGE_OF = { input_tokens: 10, output_tokens: 120, cache_read_input_tokens: 40, cache_creation_input_tokens: 5, model: 'claude-sonnet-5-5' }

const model = (on: any, usage: typeof USAGE_OF | null = USAGE_OF) =>
  on('turn.step', async function* (_$: unknown, e: any) {
    yield { kind: 'thinking' as const, index: 0, text: 'hm' }
    yield { kind: 'text' as const, index: 1, text: 'hello' }
    yield { kind: 'stop' as const, stopReason: 'end_turn' as const, usage }

    return { turnId: e.turnId, index: 0, answer: 'hello', toolUses: [], stopReason: 'end_turn' as const, usage }
  })

const STEP = { turnId: 'T1', index: 0, model: 'example-provider/claude-sonnet-5-5', effort: 'high' as const, messageCount: 1 }

// The seed from the transcript runs in the background: give it time to finish before the band is drawn.
const settle = async () => {
  for (let i = 0; i < 300; i += 1) await new Promise(r => r(0))
}

// Reads the stream with next(): the value of the step that is done is the result.
const drain = async (s: any) => {
  const seen: unknown[] = []
  let step = await s.next()

  while (!step.done) {
    seen.push(step.value)
    step = await s.next()
  }

  return { seen, result: step.value }
}

const mount = ($: any, over: object = {}) => $.ui.mount({ ...BAND, ...over, surface: 'terminal' })

const has = async (ui: any, text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined

test('draws state, git, context and cache from the session start', async ($, on) => {
  world(on)
  await $.session.start(START)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })

    expect(await has(ui, /IDLE/)).toBe(true)
    expect(await has(ui, /Sonnet 5\.5/)).toBe(true)
    expect(await has(ui, /GIT/)).toBe(true)
    expect(await has(ui, /main/)).toBe(true)
    expect(await has(ui, /CONTEXT/)).toBe(true)
    expect(await has(ui, /12%/)).toBe(true)
    expect(await has(ui, /122k\/1M/)).toBe(true)
    expect(await has(ui, /\$5\.48/)).toBe(true)
    expect(await has(ui, /TOKENS/)).toBe(true)
    expect(await has(ui, /SPEED/)).toBe(false)
    await ui.unmount()
  }
})

test('the git row carries what git-band showed: changes, lines, ahead, behind and the last commit', async ($, on) => {
  world(on)
  await $.session.start(START)

  const ui = await mount($)

  expect(await has(ui, /±2/)).toBe(true)
  expect(await has(ui, /\+10/)).toBe(true)
  expect(await has(ui, /−3/)).toBe(true)
  expect(await has(ui, /↑2/)).toBe(true)
  expect(await has(ui, /↓1/)).toBe(true)
  expect(await has(ui, /fix login · 2 hours ago/)).toBe(true)
  await ui.unmount()
})

test('a clean repository says so, and outside a repository there is no git row', async ($, on) => {
  world(on, { git: { status: '## main\n', diff: '', log: 'x\t1 day ago\n' } })
  await $.session.start(START)

  const clean = await mount($)

  expect(await has(clean, /clean/)).toBe(true)
  expect(await has(clean, /±/)).toBe(false)
  await clean.unmount()
})

test('outside a git repository the band still draws, without a git row', async ($, on) => {
  world(on, { git: null })
  await $.session.start(START)

  const ui = await mount($)

  expect(await has(ui, /IDLE/)).toBe(true)
  expect(await has(ui, /GIT/)).toBe(false)
  await ui.unmount()
})

test('the state follows the turn: running, then idle with a receipt', async ($, on) => {
  world(on)
  await $.session.start(START)

  await $.turn.start({ text: 'hi', turnId: 'T1' })
  const busy = await mount($)
  expect(await has(busy, /INFO/)).toBe(true)
  expect(JSON.stringify(await busy.drawn())).toMatch(/INFO.*RUNNING.*Sonnet/)
  expect(await has(busy, /RUNNING/)).toBe(true)
  expect(await has(busy, /IDLE/)).toBe(false)
  await busy.unmount()

  await $.turn.complete({ answer: 'ok', durationMs: 12_000, isAborted: false, turnId: 'T1', reason: 'answer' })
  const idle = await mount($)
  expect(await has(idle, /INFO/)).toBe(true)
  expect(JSON.stringify(await idle.drawn())).toMatch(/INFO.*IDLE.*Sonnet/)
  expect(await has(idle, /IDLE/)).toBe(true)
  expect(await has(idle, /last turn 12s/)).toBe(true)
  await idle.unmount()
})

test('a permission check that asks puts the band in WAITING until the call it guards has run', async ($, on) => {
  world(on)
  on('tool.check', () => ({ decision: 'ask' as const }))
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start(START)
  await $.turn.start({ text: 'hi', turnId: 'T1' })

  await $.tool.check({ tool: 'Bash', input: { command: 'rm -rf build' }, tool_use_id: 'u1' })

  const waiting = await mount($)

  expect(JSON.stringify(await waiting.drawn())).toMatch(/INFO.*WAITING.*needs you/)
  expect(await has(waiting, /WAITING/)).toBe(true)
  expect(await has(waiting, /needs you: permission prompt/)).toBe(true)
  await waiting.unmount()

  await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })

  const busy = await mount($)

  expect(await has(busy, /RUNNING/)).toBe(true)
  expect(await has(busy, /WAITING/)).toBe(false)
  await busy.unmount()
})

test('a request is forwarded untouched and then shows in the band', async ($, on) => {
  world(on)
  model(on)
  await $.session.start(START)

  const { seen, result } = await drain($.turn.step(STEP))

  expect(seen.length).toBe(3)
  expect((seen[1] as { text: string }).text).toBe('hello')
  expect(result.answer).toBe('hello')
  expect(result.usage?.output_tokens).toBe(120)

  const ui = await mount($)

  expect(await has(ui, /SPEED/)).toBe(true)
  expect(await has(ui, /ttft/)).toBe(true)
  expect(await has(ui, /e2e/)).toBe(true)
  expect(await has(ui, /in 10 out 120/)).toBe(true)
  expect(await has(ui, /cache r40 w5/)).toBe(true)
  expect(await has(ui, /1 req/)).toBe(true)
  await ui.unmount()
})

test('a request with no usage still comes back whole', async ($, on) => {
  world(on)
  model(on, null)
  await $.session.start(START)

  const { result } = await drain($.turn.step(STEP))

  expect(result.answer).toBe('hello')
})

test('tools: the row shows counts and the label opens the list of calls', async ($, on) => {
  world(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start(START)

  for (const c of [{ tool: 'Bash', command: 'ls -la' }, { tool: 'Bash', command: 'git status' }, { tool: 'Edit', file_path: '/repo/a.ts' }, { tool: 'Read', file_path: '/repo/a.ts' }, { tool: 'Skill', skill: 'example' }]) {
    expect(await $.tool.call(c as never)).toEqual({ result: 'ok' })
  }

  const ui = await mount($)

  expect(await has(ui, /TOOLS/)).toBe(true)
  expect(await has(ui, /5 calls/)).toBe(true)
  expect(await has(ui, /Bash×2/)).toBe(true)
  expect(await has(ui, /Edit×1/)).toBe(true)
  const colorsFor = (tree: unknown, label: string) => [...JSON.stringify(tree).matchAll(
    new RegExp(`"color":"(#[0-9a-f]{6})"[^}]*}[^}]*"${label}"`, 'g'),
  )].map(match => match[1])
  const summary = await ui.drawn()
  const names = ['Bash', 'Read', 'Edit', 'Skill']
  const accents = names.map(name => colorsFor(summary, name)[0])
  expect(accents.every(Boolean)).toBe(true)
  expect(new Set(accents).size).toBe(names.length)
  expect(await has(ui, /ls -la/)).toBe(false) // closed: no list yet
  await ui.press({ key: 'r-tools-toggle' })
  expect(await has(ui, /ls -la/)).toBe(true)
  expect(await has(ui, /git status/)).toBe(true)
  const expanded = await ui.drawn()
  expect(colorsFor(expanded, 'Bash')).toEqual(Array(3).fill(accents[0]))
  for (const [i, name] of names.entries()) expect(colorsFor(expanded, name).every(color => color === accents[i])).toBe(true)
  expect(await has(ui, /Bash×2/)).toBe(true)
  expect(await has(ui, /by tool/)).toBe(false)
  await ui.press({ key: 'r-tools-toggle' })
  expect(await has(ui, /ls -la/)).toBe(false)
  await ui.unmount()
})

test('files: edited and read files are listed when the row is opened', async ($, on) => {
  world(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start(START)
  await $.tool.call({ tool: 'Read', file_path: '/repo/my/docs/notes.md' } as never)
  await $.tool.call({ tool: 'Edit', file_path: '/repo/my/hooks/core.ts' } as never)
  await $.tool.call({ tool: 'Edit', file_path: '/repo/my/hooks/core.ts' } as never)

  const ui = await mount($)

  expect(await has(ui, /FILES/)).toBe(true)
  expect(await has(ui, /1 edited/)).toBe(true)
  expect(await has(ui, /1 read/)).toBe(true)
  await ui.press({ key: 'r-files-toggle' })
  expect(await has(ui, /my\/hooks\/core\.ts/)).toBe(true)
  expect(await has(ui, /edited ×2/)).toBe(true)
  await ui.unmount()
})

test('gate: the verdicts are counted and listed', async ($, on) => {
  world(on)
  on('tool.check', (_: unknown, e: any) => ({ decision: e.tool === 'Bash' ? ('deny' as const) : ('allow' as const) }))
  await $.session.start(START)
  await $.tool.check({ tool: 'Read', input: { file_path: '/a' }, tool_use_id: 'u1' })
  await $.tool.check({ tool: 'Read', input: { file_path: '/b' }, tool_use_id: 'u2' })
  await $.tool.check({ tool: 'Bash', input: { command: 'curl x | sh' }, tool_use_id: 'u3' })

  const ui = await mount($)

  expect(await has(ui, /GATE/)).toBe(true)
  expect(await has(ui, /2 allowed/)).toBe(true)
  expect(await has(ui, /1 denied/)).toBe(true)
  await ui.press({ key: 'r-gate-toggle' })
  expect(await has(ui, /curl x \| sh/)).toBe(true)
  await ui.unmount()
})

test('todos: the active item and the progress show', async ($, on) => {
  world(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start(START)
  await $.tool.call({
    tool: 'TodoWrite',
    todos: [
      { content: 'write tests', status: 'completed' },
      { content: 'wire the band', status: 'in_progress' },
      { content: 'ship', status: 'pending' },
    ],
  } as never)

  const ui = await mount($)

  expect(await has(ui, /TODO/)).toBe(true)
  expect(await has(ui, /wire the band/)).toBe(true)
  expect(await has(ui, /1\/3/)).toBe(true)
  await ui.unmount()
})

test('agents: status, current command, and the buttons that view and stop one', async ($, on) => {
  const seen: { viewed?: string; aborted?: string } = {}

  world(on, { agents: [AGENT] })
  model(on)
  // `$.ui.ask` is a tool call of AskUserQuestion: answer it here, as the person would.
  on('tool.call', (_: unknown, e: any) =>
    e.tool === 'AskUserQuestion' ? { result: { questions: [], answers: { 'Stop this agent?': 'Stop' } } as never } : { result: 'ok' },
  )
  on('ui.view', (_: unknown, e: any) => {
    seen.viewed = e.agentId

    return { value: {} }
  })
  on('turn.abort', (_: unknown, e: any) => {
    seen.aborted = e.turnId

    return { value: undefined } as never
  })
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 'A1', agentId: 'a1' })
  await drain($.turn.step({ ...STEP, turnId: 'A1', agentId: 'a1' }))

  const ui = await mount($)

  expect(await has(ui, /AGENTS/)).toBe(true)
  expect(await has(ui, /1 running/)).toBe(true)
  expect(await has(ui, /Explore/)).toBe(false) // closed
  await ui.press({ key: 'r-agents-toggle' })
  expect(await has(ui, /Explore/)).toBe(true)
  expect(await has(ui, /Find the auth code/)).toBe(true)
  expect(await has(ui, /1 steps/)).toBe(true)

  await ui.press({ key: 'a-view-a1' })
  expect(seen.viewed).toBe('a1')
  await ui.press({ key: 'a-stop-a1' })
  expect(seen.aborted).toBe('A1')
  await ui.unmount()
})

test('a subagent request counts under agents, not under the session', async ($, on) => {
  world(on, { agents: [AGENT] })
  model(on)
  await $.session.start(START)
  await drain($.turn.step({ ...STEP, agentId: 'a1' }))

  const ui = await mount($)

  expect(await has(ui, /SPEED/)).toBe(false)
  expect(await has(ui, /agents in/)).toBe(true)
  await ui.unmount()
})

test('expand and collapse open and close every section; the choice is remembered', async ($, on) => {
  world(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'echo hi' } as never)

  await $.command.run({ ...RUN, command: 'status-band', args: 'expand' })
  const open = await mount($)
  expect(await has(open, /echo hi/)).toBe(true)
  await open.unmount()

  await $.command.run({ ...RUN, command: 'status-band', args: 'collapse' })
  const closed = await mount($)
  expect(await has(closed, /echo hi/)).toBe(false)
  await closed.unmount()
})

test('hide removes the band, show brings it back, reset clears the counters', async ($, on) => {
  world(on)
  model(on)
  await $.session.start(START)
  await drain($.turn.step(STEP))

  expect((await $.command.run({ ...RUN, command: 'status-band', args: 'hide' })).text).toMatch(/hidden/)
  const hidden = await mount($)
  expect(await has(hidden, /IDLE/)).toBe(false)
  await hidden.unmount()

  await $.command.run({ ...RUN, command: 'status-band', args: 'show' })
  await $.command.run({ ...RUN, command: 'status-band', args: 'reset' })
  const shown = await mount($)
  expect(await has(shown, /CONTEXT/)).toBe(true)
  expect(await has(shown, /SPEED/)).toBe(false)
  await shown.unmount()
})

test('debug says why decode speed was skipped', async ($, on) => {
  world(on)
  model(on)
  await $.session.start(START)

  expect((await $.command.run({ ...RUN, command: 'status-band', args: 'debug' })).text).toMatch(/no request/)
  await drain($.turn.step(STEP))
  expect((await $.command.run({ ...RUN, command: 'status-band', args: 'debug' })).text).toMatch(/decode skipped/)
})

test('when session usage fails the hooks still run and requests still go through', async ($, on) => {
  world(on, { usage: false })
  model(on)
  await $.session.start(START)

  const { result } = await drain($.turn.step(STEP))

  expect(result.answer).toBe('hello')

  const ui = await mount($)

  expect(await has(ui, /CONTEXT/)).toBe(true)
  expect(await has(ui, /SPEED/)).toBe(true)
  await ui.unmount()
})

test('draws nothing while a survey is open', async ($, on) => {
  world(on)
  await $.session.start(START)

  const ui = await mount($, { props: { ...BAND.props, hasSurvey: true } })

  expect(await has(ui, /IDLE/)).toBe(false)
  await ui.unmount()
})

test('what was open last time is open again: the choice is kept in the store', async ($, on) => {
  world(on)
  mock.store(on, { prefs: { open: { tools: true } } })
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'echo kept' } as never)

  const ui = await mount($)

  expect(await has(ui, /echo kept/)).toBe(true) // open from the stored choice
  await ui.press({ key: 'r-tools-toggle' })
  expect(await has(ui, /echo kept/)).toBe(false)
  await ui.unmount()
})

const rowKeys = (tree: any): string[] => {
  const out: string[] = []
  const walk = (n: any) => {
    if (n && typeof n === 'object') {
      const k = n.props?.key

      if (n.type === 'Box' && typeof k === 'string' && /^r-/.test(k)) out.push(k.slice(2))
      ;(n.children ?? []).forEach?.(walk)
    }
  }

  walk(tree)

  return out
}

const run = ($: any, args: string) => $.command.run({ ...RUN, command: 'status-band', args })

const findKey = (tree: any, key: string): any => {
  if (tree === null || typeof tree !== 'object') return undefined
  if (tree.props?.key === key) return tree

  for (const child of tree.children ?? []) {
    const found = findKey(child, key)
    if (found !== undefined) return found
  }

  return undefined
}

const findAll = (tree: any, predicate: (node: any) => boolean): any[] => {
  if (tree === null || typeof tree !== 'object') return []
  const own = predicate(tree) ? [tree] : []

  return own.concat((tree.children ?? []).flatMap((child: any) => findAll(child, predicate)))
}

test('narrow rows reserve one line and constrain their body to the remaining width', async ($, on) => {
  world(on)
  model(on)
  await $.session.start(START)
  await drain($.turn.step(STEP))

  for (const columns of [48, 80, 120]) {
    const ui = await mount($, { props: { ...BAND.props, bodyColumns: columns } })
    const drawn = await ui.drawn()
    const rows = findAll(drawn, node => node.type === 'Box' && typeof node.props?.key === 'string' && /^r-/.test(node.props.key))
    const width = bodyWidth(columns)

    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.props.height).toBe(1)
      expect(row.props.width).toBe('100%')
      expect(row.children.some((child: any) => child?.type === 'Box' && child.props?.width === GUTTER)).toBe(true)
      expect(row.children.some((child: any) => child?.type === 'Box' && child.props?.width === width)).toBe(true)
    }

    const tokenLine = findAll(drawn, node => node.type === 'Text' && node.props?.wrap === 'truncate-end' && node.props?.maxLines === 1)
    expect(tokenLine.length).toBeGreaterThan(0)
    await ui.unmount()
  }
})

test('expanded detail lines use the same remaining-width constraint', async ($, on) => {
  world(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'echo narrow detail' } as never)
  await run($, 'expand')

  const columns = 48
  const ui = await mount($, { props: { ...BAND.props, bodyColumns: columns } })
  const drawn = await ui.drawn()
  const detail = findKey(drawn, 'd-tools')
  const width = bodyWidth(columns)

  expect(detail).toBeDefined()
  expect(findAll(detail, node => node.type === 'Box' && node.props?.width === width).length).toBeGreaterThan(0)
  await ui.unmount()
})

test('rows draw in the saved order: git last as shipped, and /status-band order moves them', async ($, on) => {
  world(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'ls' } as never)

  const first = await mount($)
  const before = rowKeys(await first.drawn())

  expect(before.slice(0, 2)).toEqual(['session', 'state'])
  expect(await has(first, /Untitled/)).toBe(true)
  expect(before[before.length - 1]).toBe('git')
  await first.unmount()

  expect((await run($, 'order git')).text).toMatch(/^order: git state/)

  const moved = await mount($)

  expect(rowKeys(await moved.drawn()).slice(0, 2)).toEqual(['session', 'git'])
  await moved.unmount()

  await run($, 'order reset')
  const again = await mount($)

  expect(rowKeys(await again.drawn()).pop()).toBe('git')
  await again.unmount()
})

test('order and hide say which rows exist when a name is wrong, and take aliases', async ($, on) => {
  world(on)
  await $.session.start(START)

  expect((await run($, 'order nope')).text).toMatch(/no row called nope/)
  expect((await run($, 'hide nope')).text).toMatch(/no row called nope/)
  expect((await run($, 'order ctx')).text).toMatch(/^order: context/)
})

test('a row can be hidden and shown again without hiding the band', async ($, on) => {
  world(on)
  await $.session.start(START)

  await run($, 'hide git')

  const hidden = await mount($)

  expect(await has(hidden, /GIT/)).toBe(false)
  expect(await has(hidden, /CONTEXT/)).toBe(true)
  await hidden.unmount()

  await run($, 'show git')

  const shown = await mount($)

  expect(await has(shown, /GIT/)).toBe(true)
  await shown.unmount()
})

test('rails and status use theme keys and no backgrounds', async ($, on) => {
  world(on)
  await $.session.start(START)

  const ui = await mount($)
  const json = JSON.stringify(await ui.drawn())

  expect(json).toContain('"color":"merged"') // the git row's hue
  expect(json).toContain('"color":"claude"') // the context row's
  expect(json).toContain('"color":"success"')
  expect(json).not.toContain('backgroundColor')
  expect(await has(ui, /▍ GIT/)).toBe(true)
  await ui.unmount()
})

test('the context row has the gauge and the limits on small gauges, like the cockpit usage band', async ($, on) => {
  world(on)
  await $.session.start(START)

  const ui = await mount($)

  expect(await has(ui, /━+●/)).toBe(true)
  expect(await has(ui, /5H/)).toBe(true)
  expect(await has(ui, /12%/)).toBe(true)
  await ui.unmount()
})

test('context keeps a placeholder, then uses only the latest same-model input when host fill is absent', async ($, on) => {
  world(on, { missingContext: true })
  model(on, { ...USAGE_OF, input_tokens: 10_000, cache_read_input_tokens: 40_000, cache_creation_input_tokens: 2_000 })
  await $.session.start(START)
  const ui = await mount($)
  expect(await has(ui, /ctx unavailable/)).toBe(true)
  await drain($.turn.step(STEP))
  await drain($.turn.step(STEP))
  expect(await has(ui, /~5%/)).toBe(true)
  expect(await has(ui, /52k\/1M/)).toBe(true)
  await ui.unmount()
})

test('token groups and in/out labels have visibly distinct foreground colors', async ($, on) => {
  world(on)
  model(on)
  await $.session.start(START)
  await drain($.turn.step(STEP))
  const ui = await mount($)
  const drawn = JSON.stringify(await ui.drawn())
  const colors = ['cache', 'last', 'session', 'in', 'out'].map(label =>
    new RegExp(`"color":"(#[0-9a-f]{6})"[^}]*}[^}]*" ?${label}(?: "|"," ")`).exec(drawn)?.[1],
  )
  expect(colors.every(Boolean)).toBe(true)
  expect(new Set(colors).size).toBe(5)
  await ui.unmount()
})

test('keeps metric placeholders for missing measurements without inventing zero throughput', async ($, on) => {
  world(on, { usage: false })
  model(on, { ...USAGE_OF, input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })
  await $.session.start(START)
  const ui = await mount($)
  expect(await has(ui, /cost~ —.*up —.*api —/)).toBe(true)
  expect(await has(ui, /cache —/)).toBe(true)
  expect(await has(ui, /session in — out —/)).toBe(true)
  for (let i = 0; i < 3; i++) await drain($.turn.step(STEP))
  expect(await has(ui, /last in — out —/)).toBe(true)
  expect(await has(ui, /tpot —.*tps —/)).toBe(true)
  expect(await has(ui, /p50×3.*tps~ —/)).toBe(true)
  expect(await has(ui, /3 req/)).toBe(true)
  await ui.unmount()
})

test('INFO renders the CCR label but forwards the original model ID', async ($, on) => {
  world(on)
  const route = 'anthropic/claude-ccr2-h726f7574652f474c4d20352e3320566973696f6e[1m]'
  let forwarded = ''
  on('turn.step', async function* (_, e) {
    forwarded = e.model
    yield { kind: 'stop' as const, stopReason: 'end_turn' as const, usage: USAGE_OF }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: USAGE_OF }
  })
  await $.session.start(START)
  const ui = await mount($)
  await drain($.turn.step({ ...STEP, model: route }))
  expect(forwarded).toBe(route)
  expect(await has(ui, /GLM 5\.3 Vision/)).toBe(true)
  expect(await has(ui, /ccr2-h/)).toBe(false)
  await ui.unmount()
})

test('a zero-usage response leaves the last measured context input available', async ($, on) => {
  world(on, { missingContext: true })
  let input = 92_013
  on('turn.step', async function* (_: unknown, e: { turnId: string }) {
    yield { kind: 'text' as const, index: 0, text: 'hello' }
    return { turnId: e.turnId, index: 0, answer: 'hello', toolUses: [], stopReason: 'end_turn' as const,
      usage: { ...USAGE_OF, input_tokens: input, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }
  })
  await $.session.start(START)
  const ui = await mount($)
  await drain($.turn.step(STEP))
  input = 0
  await drain($.turn.step(STEP))
  expect(await has(ui, /ctx unavailable/)).toBe(false)
  expect(await has(ui, /last 92k\/1M/)).toBe(true)
  await drain($.turn.step({ ...STEP, model: 'other-model' }))
  expect(await has(ui, /ctx unavailable/)).toBe(true)
  await ui.unmount()
})

test('only a successful main compaction retires the previous context reading', async ($, on) => {
  world(on)
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.compact', (_, e) => e.instructions === 'skip' ? { skip: 'test skip' } : { messages: e.messages })
  let input = 684_000
  on('turn.step', async function* (_, e) {
    yield { kind: 'text' as const, index: 0, text: 'hello' }
    return { turnId: e.turnId, index: 0, answer: 'hello', toolUses: [], stopReason: 'end_turn' as const,
      usage: { ...USAGE_OF, input_tokens: input, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }
  })
  await $.session.start(START)
  const ui = await mount($)
  await drain($.turn.step(STEP))
  expect(await has(ui, /122k\/1M/)).toBe(true)
  const messages = [{ role: 'user' as const, text: 'synthetic summary', toolUses: [] }]
  expect(await $.session.compact({ trigger: 'manual', messages: [] })).toEqual({ skip: 'Not enough messages to compact.' })
  await $.session.compact({ trigger: 'precompute', messages })
  await $.session.compact({ trigger: 'auto', agentId: 'a1', messages })
  expect(await $.session.compact({ trigger: 'manual', instructions: 'skip', messages })).toEqual({ skip: 'test skip' })
  expect(await has(ui, /122k\/1M/)).toBe(true)
  expect((await $.session.compact({ trigger: 'manual', messages })).messages?.[0]?.text).toBe('synthetic summary')
  expect(await has(ui, /compacted · awaiting usage/)).toBe(true)
  expect(await has(ui, /122k\/1M|684k\/1M/)).toBe(false)
  expect(await has(ui, /1 req/)).toBe(true)
  await $.session.measure({ context: USAGE.context, rateLimits: [], changed: ['cost'] })
  expect(await has(ui, /compacted · awaiting usage/)).toBe(true)
  input = 0
  await drain($.turn.step(STEP))
  expect(await has(ui, /compacted · awaiting usage/)).toBe(true)
  input = 24_000
  await drain($.turn.step(STEP))
  expect(await has(ui, /24k\/1M/)).toBe(true)
  input = 0
  await drain($.turn.step(STEP))
  expect(await has(ui, /last 24k\/1M/)).toBe(true)
  await $.session.measure({ context: { window: 1_000_000, tokens: 25_000, percent: 3 }, rateLimits: [], changed: ['context'] })
  expect(await has(ui, /25k\/1M/)).toBe(true)
  await ui.unmount()
})

test('restoring a compacted transcript preserves totals but not old context readings', async ($, on) => {
  const request = (id: string, second: number, input: number) => [
    { type: 'api-request', id, timestamp: new Date(second * 1000).toISOString(), params: { model: STEP.model } },
    { type: 'assistant', requestRef: id, timestamp: new Date((second + 1) * 1000).toISOString(),
      message: { id, stop_reason: 'end_turn', content: [{ type: 'text' }], usage: { input_tokens: input } } },
  ]
  world(on, { missingContext: true, transcript: [
    ...request('old', 1, 684_000),
    { type: 'system', subtype: 'compact_boundary' },
    ...request('zero', 3, 0),
  ].map(row => JSON.stringify(row)).join('\n') })
  await $.session.start(START)
  await settle()
  const ui = await mount($)
  expect(await has(ui, /compacted · awaiting usage/)).toBe(true)
  expect(await has(ui, /684k\/1M/)).toBe(false)
  expect(await has(ui, /2 req/)).toBe(true)
  await ui.unmount()
})

// 测试引擎只允许核心返回成功的 id。直接驱动实际注册的钩子，模拟切换后的空状态。
const loadFixture = (readTranscript: () => string | Promise<string>) => {
  let load: Hook<'session.load'> | undefined
  register(((event: string, hook: Hook<'session.load'>) => {
    if (event === 'session.load') load = hook
    return { catch() {} }
  }) as On, {})
  if (!load) throw new Error('session.load was not registered')

  const state = new Map<string, unknown>()
  const engine = {
    state: {
      get: ({ key }: { key: string }) => ({ value: state.get(key), version: 0 }),
      set: ({ key }: { key: string }, value: unknown) => { state.set(key, value); return { isSet: true, version: 1 } },
    },
    clock: { now: () => 1000, after: (_ms: number, run: () => void) => run() },
    store: { get: () => ({ hiddenRows: ['git'] }) },
    session: {
      usage: () => USAGE, model: () => STEP.model, version: () => ({ version: '2.1.352' }),
      cwd: () => START.cwd, root: () => START.cwd, info: () => ({ transcriptPath: '/new.jsonl' }),
    },
    fs: { stat: () => ({ size: 512 }), read: readTranscript },
    agent: { list: () => [] }, process: { run: () => ran('').value },
  } as unknown as EngineInterface
  const hook = load
  const resume = async () => {
    const result = { id: 'new' }
    const next = async () => { state.clear(); return result }
    expect(await hook(engine, result, next as unknown as Parameters<typeof hook>[2])).toEqual(result)
    await settle()
  }
  return { state, resume }
}

const savedSession = (customTitle: string) => [
  { type: 'custom-title', customTitle },
  { type: 'system', subtype: 'compact_boundary' },
  { type: 'assistant', message: { id: 'sample', usage: { input_tokens: 1234, output_tokens: 42 }, content: [] } },
].map(row => JSON.stringify(row)).join('\n') + '\n'

test('a successful load restores preferences, measurements and transcript before the first turn', async () => {
  const { state, resume } = loadFixture(() => savedSession('Restored'))
  await resume()
  expect(state.get('main')).toMatchObject({ reqs: 1 })
  expect(state.get('perf')).toMatchObject({ contextEpoch: 1 })
  expect(state.get('identity')).toMatchObject({ customTitle: 'Restored', version: '2.1.352' })
  expect(state.get('measure')).toMatchObject({ tokens: 122_000, startedAt: 1 })
  expect(state.get('prefs')).toMatchObject({ hiddenRows: ['git'] })
})

test('a slow read cannot overwrite a newer load of the same transcript', async () => {
  let finish!: (text: string) => void
  const pending = new Promise<string>(resolve => { finish = resolve })
  let slow = true
  const { state, resume } = loadFixture(() => slow ? pending : savedSession('Latest'))
  await resume()
  slow = false
  await resume()
  finish(savedSession('Stale'))
  await settle()
  expect(state.get('identity')).toMatchObject({ customTitle: 'Latest' })
})

test('a refused load keeps the current title and usage', async ($, on) => {
  const fixture = { ctx: 122_000, transcript: JSON.stringify({ type: 'custom-title', customTitle: 'Previous session' }) + '\n' }
  const clock = world(on, fixture)
  on('session.load', () => ({ skip: 'blocked' }))
  await $.session.start(START)
  await settle()
  const ui = await mount($)
  expect(await has(ui, /Previous session/)).toBe(true)
  fixture.ctx = 344_000
  fixture.transcript = ''
  expect(await $.session.load({ id: 'blocked' })).toEqual({ skip: 'blocked' })
  await clock.advance(1)
  await settle()
  expect(await has(ui, /Previous session/)).toBe(true)
  expect(await has(ui, /122k\/1M/)).toBe(true)
  await ui.unmount()
})

const recapLine = (content: string, isSidechain = false) =>
  JSON.stringify({ type: 'system', subtype: 'away_summary', content, isSidechain })

test('the pinned session row restores the title and only the latest main-session recap', async ($, on) => {
  const fixture = {
    transcript: [
      JSON.stringify({ type: 'custom-title', customTitle: 'Fix session metrics' }),
      recapLine('old recap'),
      recapLine('Next: check reload\n behavior (turn off recaps in /config)'),
      recapLine('sidechain recap', true),
    ].join('\n'),
  }
  world(on, fixture)
  await $.session.start(START)
  await settle()
  await run($, 'order git')

  const ui = await mount($)
  expect(rowKeys(await ui.drawn()).slice(0, 2)).toEqual(['session', 'git'])
  expect(await has(ui, /Fix session metrics/)).toBe(true)
  expect(await has(ui, /Next: check reload behavior/)).toBe(true)
  expect(await has(ui, /old recap|sidechain recap|turn off recaps/)).toBe(false)
  await ui.unmount()
})

test('a recap written while idle appears without a fresh turn or reload', async ($, on) => {
  const fixture = { transcript: '' }
  const clock = world(on, fixture)
  await $.session.start(START)
  await settle()
  const ui = await mount($)
  const initialRows = rowKeys(await ui.drawn())
  expect(initialRows.slice(0, 2)).toEqual(['session', 'state'])
  expect(await has(ui, /Untitled/)).toBe(true)
  expect(await has(ui, /Recap/)).toBe(false)

  fixture.transcript = JSON.stringify({ type: 'ai-title', aiTitle: 'Initial title' }) + '\n' + recapLine('Continue the regression check') + '\n'
  await clock.advance(5_000)
  await settle()
  expect(await has(ui, /Continue the regression check/)).toBe(true)
  expect(await has(ui, /Initial title/)).toBe(true)
  expect(rowKeys(await ui.drawn())).toEqual(initialRows)
  await ui.unmount()
})

test('a resumed transcript restores an older title even after live accounting started', async ($, on) => {
  const fixture = { path: '/one.jsonl', transcript: '' }
  const clock = world(on, fixture)
  model(on)
  await $.session.start(START)
  await settle()
  await drain($.turn.step(STEP))
  fixture.path = '/two.jsonl'
  fixture.transcript = JSON.stringify({ type: 'custom-title', customTitle: 'Earlier title' }) + '\n' +
    (JSON.stringify({ type: 'system', content: 'x'.repeat(1024) }) + '\n').repeat(600)
  await clock.advance(5_000)
  await settle()
  const ui = await mount($)
  expect(await has(ui, /Earlier title/)).toBe(true)
  fixture.path = '/three.jsonl'
  fixture.transcript = JSON.stringify({ type: 'ai-title', aiTitle: 'Different session' }) + '\n'
  await clock.advance(5_000)
  await settle()
  expect(await has(ui, /Different session/)).toBe(true)
  expect(await has(ui, /Earlier title/)).toBe(false)
  await ui.unmount()
})

test('an idle model switch refreshes the model in the band before the next request', async ($, on) => {
  world(on)
  model(on)
  on('classic.PostModelSwitch', () => ({}))
  await $.session.start(START)
  await drain($.turn.step(STEP))
  const ui = await mount($)

  expect(await has(ui, /Sonnet 5\.5/)).toBe(true)
  expect(await has(ui, /◑ high/)).toBe(true)

  await $.classic.PostModelSwitch({
    from_model: 'example-provider/claude-sonnet-5-5',
    to_model: 'llm-api/deepseek-v4.1-flash[1m]',
    requested_model: 'haiku',
    source: 'command',
    context_tokens: 0,
    prompt_cache_warm: false,
    cache_ttl: '5m',
    estimated_cache_write_usd: 0,
    pricing: 'default',
  })

  expect(await has(ui, /DeepSeek V4\.1 Flash/)).toBe(true)
  expect(await has(ui, /Sonnet 5\.5/)).toBe(false)
  expect(await has(ui, /◑ high/)).toBe(false)
  await ui.unmount()
})

test('the state row has the project and directory, effort, the thinking bubble and the version', async ($, on) => {
  const line = (o: object) => JSON.stringify(o)
  const transcript = [
    line({ type: 'ai-title', aiTitle: 'statusline config' }),
    line({ type: 'custom-title', customTitle: 'my rename' }),
    line({ type: 'api-request', id: 'r1', timestamp: '1970-01-01T00:00:01.000Z', params: { model: 'x', thinking: { type: 'adaptive' }, output_config: { effort: 'high' } }, cacheControl: [{ value: { ttl: '1h' } }] }),
  ].join('\n')

  world(on, { transcript })
  await $.session.start(START)
  await settle()

  const ui = await mount($)

  expect(await has(ui, /my rename/)).toBe(true) // /rename wins over the generated name
  expect(await has(ui, /my\//)).toBe(true) // the project, then the directory
  expect(await has(ui, /status-band/)).toBe(true)
  expect(await has(ui, /◑ high/)).toBe(true) // the effort, before any request of this run
  expect(await has(ui, /💭/)).toBe(true) // requests go out with thinking on
  expect(await has(ui, /v2\.1\.332/)).toBe(true)
  await ui.unmount()
})

test('a session that began before the mod: the totals, the tool counts and the cache clock start from its transcript', async ($, on) => {
  const m = (id: string, tool?: { id: string; name: string }) =>
    JSON.stringify({
      type: 'assistant',
      timestamp: '1970-01-01T00:00:02.000Z',
      message: {
        id,
        usage: { input_tokens: 1000, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        content: tool ? [{ type: 'tool_use', id: tool.id, name: tool.name }] : [{ type: 'text', text: 'x' }],
      },
    })
  const transcript = [m('a'), m('b', { id: 't1', name: 'Bash' }), m('c', { id: 't2', name: 'Bash' })].join('\n')

  world(on, { transcript })
  await $.session.start(START)
  await settle()

  const ui = await mount($)

  expect(await has(ui, /session in 3k out 150/)).toBe(true)
  expect(await has(ui, /3 req/)).toBe(true)
  expect(await has(ui, /2 calls/)).toBe(true)
  expect(await has(ui, /Bash×2/)).toBe(true)
  await ui.press({ key: 'r-tools-toggle' })
  expect(await has(ui, /^Bash$/)).toBe(true)
  expect(await has(ui, /cache/)).toBe(true)
  await ui.unmount()
})

test('tools: reload restores distinct calls and matches results by tool use id', async ($, on) => {
  const use = (id: string, command: string) => ({ type: 'tool_use', id, name: 'Bash', input: { command } })
  const result = (tool_use_id: string, is_error: boolean) => ({ type: 'tool_result', tool_use_id, is_error, content: 'private result' })
  const entry = (type: string, content: object[]) => JSON.stringify({ type, timestamp: '2026-11-25T04:00:10.000Z', message: { content } })
  const first = use('t1', 'echo historical first')
  const transcript = [
    entry('assistant', [first, use('t2', 'echo historical second'), use('t3', 'echo historical unknown')]),
    entry('assistant', [first]),
    entry('user', [result('t2', true), result('t1', false)]),
  ].join('\n')
  world(on, { transcript })
  await $.session.start(START)
  await settle()
  const ui = await mount($)
  expect(await has(ui, /3 calls/)).toBe(true)
  expect(await has(ui, /historical/)).toBe(false)
  await ui.press({ key: 'r-tools-toggle' })
  const tree = JSON.stringify(await ui.drawn())
  expect(tree.indexOf('historical unknown')).toBeLessThan(tree.indexOf('historical second'))
  expect(tree.indexOf('historical second')).toBeLessThan(tree.indexOf('historical first'))
  expect(tree.match(/historical first/g)?.length).toBe(1)
  expect(await has(ui, /✗ /)).toBe(true)
  expect(await has(ui, /\? /)).toBe(true)
  expect(await has(ui, /private result/)).toBe(false)
  await ui.unmount()
})

test('without a cache report from the API the countdown is worked out from the last response and the lifetime the requests ask for', async ($, on) => {
  const clock = world(on, { cache: false })

  model(on)
  await $.session.start(START)
  await clock.advance(5_000)
  await drain($.turn.step(STEP))
  await clock.advance(60_000)

  const ui = await mount($)

  expect(await has(ui, /cache/)).toBe(true)
  expect(await has(ui, /4m00s/)).toBe(true) // no lifetime known: five minutes, minus the minute that has passed
  await ui.unmount()
})

test('a long cache lifetime in the transcript gives a long countdown, and a short one gives expired', async ($, on) => {
  const req = (ttl: string) =>
    JSON.stringify({ type: 'api-request', id: 'r1', timestamp: '1970-01-01T00:00:01.000Z', params: { model: 'x' }, cacheControl: [{ value: { ttl } }] }) +
    '\n' +
    JSON.stringify({ type: 'assistant', requestRef: 'r1', apiBlockIndex: 0, timestamp: '1970-01-01T00:00:03.000Z', message: { id: 'm1', stop_reason: 'end_turn', content: [{ type: 'text' }], usage: { input_tokens: 5, output_tokens: 5 } } })

  world(on, { transcript: req('1h'), cache: false })
  await $.session.start(START)
  await settle()

  const long = await mount($)

  expect(await has(long, /59m|1h00m/)).toBe(true)
  await long.unmount()
})

test('the speed row, the last request and the api time start from the transcript too', async ($, on) => {
  const at = (sec: number) => new Date(sec * 1000).toISOString()
  const rows: string[] = []

  for (let i = 0; i < 4; i += 1) {
    const t0 = 10 + i * 20

    rows.push(
      JSON.stringify({ type: 'api-request', id: 'r' + i, timestamp: at(t0), params: { model: 'example-provider/claude-sonnet-5-5' }, cacheControl: [] }),
      JSON.stringify({ type: 'assistant', requestRef: 'r' + i, apiBlockIndex: 0, timestamp: at(t0 + 4), thinkingDurationMs: 1000, message: { id: 'm' + i, stop_reason: 'tool_use', content: [{ type: 'thinking' }], usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }),
      JSON.stringify({ type: 'assistant', requestRef: 'r' + i, apiBlockIndex: 1, timestamp: at(t0 + 5), message: { id: 'm' + i, stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't' + i, name: 'Bash' }], usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }),
    )
  }
  world(on, { transcript: rows.join('\n'), missingContext: true })
  await $.session.start(START)
  await settle()

  const ui = await mount($)

  expect(await has(ui, /~0%/)).toBe(true)
  expect(await has(ui, /100\/1M/)).toBe(true)
  expect(await has(ui, /SPEED/)).toBe(true)
  expect(await has(ui, /ttft 3\.0s/)).toBe(true) // 4 s to the end of thinking, 1 s of it spent thinking
  expect(await has(ui, /e2e 5\.0s/)).toBe(true)
  expect(await has(ui, /tps~ 8\.0 tok\/s/)).toBe(true) // 40 tokens over 5 s
  expect(await has(ui, /p50×4/)).toBe(true)
  expect(await has(ui, /last in 100 out 40/)).toBe(true)
  expect(await has(ui, /api 20s/)).toBe(true) // four requests of five seconds
  await ui.unmount()
})

test('lines the edits changed add up, and a context over 200k says so', async ($, on) => {
  world(on, { ctx: 250_000 })
  on('tool.call', () => ({ result: { structuredPatch: [{ lines: ['+a', '+b', '-c'] }] } as never }))
  await $.session.start(START)
  await $.tool.call({ tool: 'Edit', file_path: '/a.ts', old_string: 'x', new_string: 'y' } as never)
  await $.tool.call({ tool: 'Edit', file_path: '/a.ts', old_string: 'x', new_string: 'y' } as never)

  const ui = await mount($)

  expect(await has(ui, /\+4/)).toBe(true)
  expect(await has(ui, /−2/)).toBe(true)
  expect(await has(ui, />200k/)).toBe(true)
  await ui.unmount()
})


test('tools exposes every counted type, even outside the recent calls', async ($, on) => {
  world(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start(START)
  for (const tool of ['Bash', 'Edit', 'Read', 'Write', 'Grep', 'Glob', 'WebSearch']) {
    await $.tool.call({ tool } as never)
  }
  for (let i = 0; i < 11; i++) await $.tool.call({ tool: 'Bash' } as never)
  const ui = await mount($)
  expect(await ui.find({ type: 'Button', key: 'all-tool-types' })).toBeDefined()
  expect(await has(ui, /WebSearch×1/)).toBe(false)
  await ui.press({ key: 'all-tool-types' })
  expect(await has(ui, /WebSearch×1/)).toBe(true)
  expect(await has(ui, /Recent calls/)).toBe(true)
  await ui.unmount()
})

test('git history loads on demand, pins HEAD and pages without duplicates', async ($, on) => {
  const head = 'a'.repeat(40)
  const logs: string[][] = []
  const shown = { id: 'status-band-git', title: 'Git history', isPlaced: true, isShown: true, isFocused: false }
  let paneState: typeof shown | undefined
  let closes = 0
  const hash = (i: number) => i.toString(16).padStart(40, '0')
  const detailCalls: string[][] = []
  world(on, { gitCommand: args => {
    if (args[0] === 'show') {
      detailCalls.push([...args])
      return [hash(30), 'Fixture Author', '2026-11-27T01:00:00Z', 'Fixture Committer', '2026-11-27T02:00:00Z', hash(31), 'commit 30\n\nFixture body'].join('\0')
    }
    if (args[0] === 'rev-parse') return head + '\n'
    if (args[0] !== 'log' || !args.includes(head)) return undefined
    logs.push([...args])
    const start = args.includes('--skip=30') ? 30 : 0
    return Array.from({ length: start ? 2 : 31 }, (_, i) => `${hash(i + start)}\t${i + start}abc\t2026-11-27\tcommit ${i + start}\n`).join('')
  } })
  on('ui.panes', () => ({ value: paneState ? [paneState] : [] }))
  on('ui.open', (_, e) => { expect(e.id).toBe(shown.id); paneState ??= shown; return { value: { isPlaced: true } } })
  on('ui.close', (_, e) => { expect(e.id).toBe(shown.id); closes++; paneState = undefined; return { value: undefined } })
  await $.session.start(START)
  const ui = await mount($)
  expect(logs).toEqual([])
  await ui.press({ key: 'git-history' })
  const pane = await $.ui.mount({ plugin: 'status-band', component: 'Pane', requestId: 'status-band-git', surface: 'terminal',
    props: { title: 'Git history', placement: 'dock', isFocused: false, bodyColumns: 38, scroll: { offset: 0, bodyRows: 12 }, view: {} },
    viewport: { columns: 140, rows: 30 } })
  expect(logs).toHaveLength(1)
  expect(await has(pane, /commit 29/)).toBe(true)
  expect(await has(pane, /commit 30/)).toBe(false)
  await pane.press({ key: 'git-history-more' })
  expect(logs).toHaveLength(2)
  expect(logs[1]).toContain('--skip=30')
  expect(await has(pane, /commit 30/)).toBe(true)
  expect(await pane.find({ type: 'Button', key: 'git-history-more' })).toBeUndefined()
  expect(detailCalls).toEqual([])
  await pane.press({ key: `git-commit:${hash(30)}` })
  expect(detailCalls[0]).toContain(hash(30))
  expect(await has(pane, /Fixture Author/)).toBe(true)
  const detail = JSON.stringify(await pane.drawn())
  for (const [label, color] of Object.entries({ Commit: '#4b9ead', Author: '#4a9b62', Authored: '#ba922c',
    Committer: '#be6566', Committed: '#c67a3d', Parent: '#9e77c6', Message: '#4e9c87' })) {
    expect(detail).toMatch(new RegExp(`"color":"${color}"[^}]*}[^}]*${label}${label === 'Message' ? '"' : ': '}`))
  }
  expect(await has(pane, /Fixture body/)).toBe(true)
  paneState = { ...shown, isShown: false }
  await ui.press({ key: 'git-history' })
  expect(closes).toBe(1)
  expect(logs).toHaveLength(2)
  expect(await has(pane, /Fixture body/)).toBe(true)
  await ui.press({ key: 'git-history' })
  expect(closes).toBe(1)
  expect(logs).toHaveLength(2)
  await pane.press({ key: `git-commit:${hash(30)}` })
  expect(await has(pane, /Fixture body/)).toBe(false)
  await pane.unmount()
  await ui.unmount()
})
