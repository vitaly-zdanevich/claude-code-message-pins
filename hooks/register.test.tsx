import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'pins',
  component: 'Pane',
  requestId: 'pins',
  props: {
    title: 'Pins',
    isFocused: true,
    bodyColumns: 80,
    placement: 'inline',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const presentation = { isFullscreen: false, columns: 195 } as const
const origin = { kind: 'composer' } as const

const TALK = [
  { role: 'user', text: 'First question', toolUses: [], uuid: 'u1' },
  { role: 'assistant', text: 'First answer', toolUses: [], uuid: 'a1' },
  { role: 'user', text: 'Second question', toolUses: [], uuid: 'u2' },
  { role: 'assistant', text: 'Let me look', toolUses: [{ tool_use_id: 't', tool: 'Bash', input: {} }], uuid: 'a2' },
  { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 't', text: 'x', isError: false }], uuid: 'u3' },
  { role: 'user', text: 'Base directory for this skill: /x', toolUses: [], uuid: 'u4' },
  { role: 'assistant', text: 'Second answer', toolUses: [], uuid: 'a3' },
  { role: 'user', text: '<command-name>/pin</command-name>', toolUses: [], uuid: 'u5' },
]

const engine = (on: any, sessionId: () => string) => {
  mock.store(on)
  mock.clock(on, { now: 1_000_000 })
  on('session.messages', () => ({ value: TALK }))
  on('session.id', () => ({ value: sessionId() }))
  on('session.root', () => ({ value: '/home/me/project' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
}

test('/pin saves the final answer, /pins opens it, and it can be removed', async ($, on) => {
  engine(on, () => 's1')
  const last = await $.command.run({ command: 'pin', args: '', origin, presentation })
  expect(last.text).toContain('Second question')
  const older = await $.command.run({ command: 'pin', args: '2 My title', origin, presentation })
  expect(older.text).toContain('My title')
  const none = await $.command.run({ command: 'pin', args: '9', origin, presentation })
  expect(none.text).toContain('Not pinned')

  await $.command.run({ command: 'pins', args: 'SECOND ANSWER', origin, presentation })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Button', text: /My title/ })).toBe(undefined)
  const row = await ui.find({ type: 'Button', text: /Second question/ })
  await ui.press({ key: row!.key! })
  const answer = await ui.find({ type: 'Markdown' })
  expect((answer as any).props.text).toBe('Second answer')

  await ui.press({ key: 'switch' })

  // The kit has no conversation to scroll: the press must say so, not fail in silence.
  expect(await ui.find({ type: 'Text', text: /no scroll to the question/ })).toBeDefined()

  await ui.press({ key: 'remove' })
  expect(await ui.find({ type: 'Button', text: /My title/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /Second question/ })).toBe(undefined)
  await ui.unmount()
})

test('a pin of another session asks to load it, and says why when it cannot', async ($, on) => {
  let id = 's1'
  engine(on, () => id)
  const loads: unknown[] = []
  on('session.load', (_: unknown, e: any) => {
    loads.push(e.id)

    return { skip: 'a hook said no' }
  })

  await $.command.run({ command: 'pin', args: 'Mine', origin, presentation })
  id = 's2'
  await $.command.run({ command: 'pins', args: '', origin, presentation })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const row = await ui.find({ type: 'Button', text: /Mine/ })
  await ui.press({ key: row!.key! })
  await ui.press({ key: 'switch' })
  expect(loads).toEqual(['s1'])
  expect(await ui.find({ type: 'Text', text: /a hook said no/ })).toBeDefined()
  await ui.unmount()
})

test('the button under an answer pins it, then unpins it', async ($, on) => {
  engine(on, () => 's1')
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('command.register', (_: unknown, e: any) => ({ value: { command: e.name } }))
  await $.session.start({ cwd: '/home/me/project', surface: 'terminal', isInteractive: true })

  const mount = (requestId: string, isFullscreen: boolean) => $.ui.mount({
    plugin: 'pins',
    surface: 'terminal',
    component: 'AssistantMessage',
    requestId,
    viewport: { columns: 120, rows: 40, isFullscreen },
    props: { text: 'x', isFirstOfReply: true },
  })

  // A progress note before a tool call is not an answer, and the default layout has no clicks.
  const note = await mount('a2', true)
  expect(await note.find({ type: 'Button' })).toBe(undefined)
  await note.unmount()
  const inline = await mount('a1', false)
  expect(await inline.find({ type: 'Button' })).toBe(undefined)
  await inline.unmount()

  const ui = await mount('a1', true)
  await ui.press({ key: 'pin' })
  expect(await ui.find({ type: 'Button', text: /Pinned/ })).toBeDefined()

  // The same answer pinned once more by the command, and another one: the click removes both of the first.
  await $.command.run({ command: 'pin', args: '2 Twice', origin, presentation })
  await $.command.run({ command: 'pin', args: 'Other', origin, presentation })
  await ui.press({ key: 'pin' })
  expect(await ui.find({ type: 'Button', text: /Pinned/ })).toBe(undefined)
  await ui.unmount()

  await $.command.run({ command: 'pins', args: '', origin, presentation })
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ type: 'Button', text: /First question|Twice/ })).toBe(undefined)
  expect(await pane.find({ type: 'Button', text: /Other/ })).toBeDefined()
  await pane.unmount()
})
