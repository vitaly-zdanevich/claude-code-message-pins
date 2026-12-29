import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionMessage } from 'claude-code'

import type { Pin, PinRow } from '../types'

const PANE = 'pins'
const KEY_PREFIX = 'pin:'
const PAGE_SIZE = 9
const MAX_ANSWER = 60_000
const MAX_QUESTION = 10_000

const rows = atom({ plugin: 'pins', key: 'rows' } as const, [], { shape: 'rows-1' })
const opened = atom({ plugin: 'pins', key: 'opened' } as const, null, { shape: 'opened-1' })
const page = atom({ plugin: 'pins', key: 'page' } as const, 0, { shape: 'page-1' })
const notice = atom({ plugin: 'pins', key: 'notice' } as const, '', { shape: 'notice-1' })
const answers = atom({ plugin: 'pins', key: 'answers' } as const, [], { shape: 'answers-1' })
const pinned = atom({ plugin: 'pins', key: 'pinned' } as const, [], { shape: 'pinned-2' })

type Exchange = { question: string; answer: string; rowId?: string; answerId?: string }

// User rows that the engine or a skill wrote, not the person.
const NOT_A_PROMPT =
  /^\s*(<(local-command|system-reminder|task-notification|bash-)|Base directory for this skill:|\[Request interrupted)/

const cleanPrompt = (text: string): string => {
  const command = /<command-name>([\s\S]*?)<\/command-name>/.exec(text)?.[1]
  if (command === undefined) return text.trim()
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? ''

  return `${command} ${args}`.trim()
}

/** The questions that have an answer, newest first. */
const exchangesOf = (messages: readonly SessionMessage[]): Exchange[] => {
  const found: Exchange[] = []
  let current: Exchange | undefined
  let isAfterTool = false

  for (const message of messages) {
    if (message.role === 'user') {
      if ((message.toolResults?.length ?? 0) > 0) continue
      if (message.text.trim() === '' || NOT_A_PROMPT.test(message.text)) continue
      current = { question: cleanPrompt(message.text), answer: '', rowId: message.uuid }
      isAfterTool = false
      found.push(current)
      continue
    }
    if (current === undefined) continue

    // The answer is the text after the last tool call: what precedes it is progress notes.
    if (message.text.trim() !== '') {
      current.answer = isAfterTool || current.answer === ''
        ? message.text
        : `${current.answer}\n\n${message.text}`
      current.answerId = message.uuid
      isAfterTool = false
    }
    if (message.toolUses.length > 0) isAfterTool = true
  }

  return found.filter(one => one.answer !== '').reverse()
}

const oneLine = (text: string, width: number): string => {
  const flat = [...text.replace(/\s+/g, ' ').trim()]

  return flat.length > width ? `${flat.slice(0, Math.max(1, width - 1)).join('')}…` : flat.join('')
}

const cut = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}\n\n(cut: the rest is in the session)` : text

const age = (ms: number): string => {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`

  return `${Math.floor(minutes / (60 * 24))}d`
}

const shellQuote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`

const resumeLine = (pin: PinRow): string =>
  `cd ${shellQuote(pin.cwd)} && claude --resume ${pin.sessionId}`

/** Reads the pins from the disk: another session may have added some. */
const refresh = async ($: EngineInterface): Promise<PinRow[]> => {
  const keys = (await $.store.keys()).filter(key => key.startsWith(KEY_PREFIX))
  const pins = await Promise.all(keys.map(key => $.store.get(key) as Promise<Pin | undefined>))
  const list = pins
    .filter((pin): pin is Pin => pin !== undefined)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(({ id, title, createdAt, sessionId, cwd }) => ({ id, title, createdAt, sessionId, cwd }))
  await update($, rows, () => list)
  await update($, pinned, () => pins.flatMap(pin => pin?.answerId ?? []))

  return list
}

/** Finds the rows that end an answer: those get the button. */
const markAnswers = async ($: EngineInterface): Promise<void> => {
  const messages = await $.session.messages({ last: 4096 })
  if ('deny' in messages) return
  const ids = exchangesOf(messages).flatMap(one => one.answerId ?? [])
  await update($, answers, () => ids)
}

const savePin = async ($: EngineInterface, exchange: Exchange, title = ''): Promise<Pin> => {
  const createdAt = await $.clock.now()
  const pin: Pin = {
    id: `${createdAt}-${Math.random().toString(36).slice(2, 8)}`,
    title: oneLine(title === '' ? exchange.question : title, 200),
    question: cut(exchange.question, MAX_QUESTION),
    answer: cut(exchange.answer, MAX_ANSWER),
    createdAt,
    sessionId: await $.session.id(),
    cwd: await $.session.root(),
    rowId: exchange.rowId,
    answerId: exchange.answerId,
  }
  await $.store.set(KEY_PREFIX + pin.id, pin)
  await refresh($)

  return pin
}

/** Removes every pin of the answer: /pin can pin one twice. Answers whether it had any. */
const unpin = async ($: EngineInterface, answerId: string): Promise<boolean> => {
  const keys = (await $.store.keys()).filter(key => key.startsWith(KEY_PREFIX))
  const pins = await Promise.all(keys.map(key => $.store.get(key) as Promise<Pin | undefined>))
  const ids = pins.flatMap(pin => (pin?.answerId === answerId ? [pin.id] : []))
  if (ids.length === 0) return false

  await Promise.all(ids.map(id => $.store.delete(KEY_PREFIX + id)))
  await update($, opened, pin => (pin !== null && ids.includes(pin.id) ? null : pin))
  await refresh($)

  return true
}

/** The button under an answer: the first click pins it, the second one unpins it. */
const togglePin = async ($: EngineInterface, answerId: string): Promise<void> => {
  if (await unpin($, answerId)) return

  const messages = await $.session.messages({ last: 4096 })
  const exchange = 'deny' in messages
    ? undefined
    : exchangesOf(messages).find(one => one.answerId === answerId)
  if (exchange === undefined) return void $.ui.toast('Not pinned: this answer is no longer in the conversation')
  await savePin($, exchange)
}

const openPin = async ($: EngineInterface, id: string): Promise<void> => {
  const pin = (await $.store.get(KEY_PREFIX + id)) as Pin | undefined
  await update($, notice, () => (pin === undefined ? 'This pin was removed in another session.' : ''))
  await update($, opened, () => pin ?? null)
  if (pin === undefined) await refresh($)
}

/** Moves the conversation to the question; answers why when it cannot. */
const jump = async ($: EngineInterface, pin: Pin): Promise<string | undefined> => {
  if (pin.rowId === undefined) return 'the pin has no position in the conversation'
  try {
    return (await $.ui.scroll({ to: { requestId: pin.rowId }, block: 'start' })).deny
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

const switchTo = async ($: EngineInterface, pin: Pin, isScrollable: boolean): Promise<void> => {
  if (pin.sessionId !== (await $.session.id())) {
    try {
      const loaded = await $.session.load({ id: pin.sessionId })
      if (loaded.skip !== undefined) {
        await update($, notice, () => `Not switched: ${loaded.skip}`)

        return
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      await update($, notice, () => `Not switched: ${reason}. In a new terminal: ${resumeLine(pin)}`)

      return
    }

    // The swap clears $.state: without this, the pane would say that there are no pins.
    await refresh($)
    await markAnswers($)
    await update($, opened, () => pin)

    // Inline, the pane would cover the end of the conversation just switched to.
    if (!isScrollable) return $.ui.close({ id: PANE })
  }

  // Only the fullscreen layout scrolls: elsewhere the terminal owns the scrollback.
  if (!isScrollable) return void (await update($, notice, () => ''))
  const deny = await jump($, pin)
  await update($, notice, () =>
    deny === undefined ? '' : `This is its session, but no scroll to the question: ${deny}`)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'pin',
      description: 'Pin the last question and its answer',
      argumentHint: '[N-th from the end] [title]',
    })
    await $.command.register({
      name: 'pins',
      description: 'List the pinned answers of all sessions, open one or switch to it',
      argumentHint: '[text to find]',
      immediate: true,
    })
    await refresh($)
    await markAnswers($)

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    await markAnswers($)

    return result
  })

  // A resume, a clear and a rewind change the rows, and a swap clears $.state.
  on('session.load', async ($, e, next) => {
    const result = await next(e)
    if (result.skip === undefined) {
      // The swap is done: a failure here may only cost the buttons.
      await refresh($).then(() => markAnswers($)).catch(() => undefined)
    }

    return result
  })

  // Only the fullscreen layout gets the clicks: elsewhere the button would be dead text.
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.viewport?.isFullscreen !== true || e.props.isSummary) return next(e)
    if (!(await read($, answers)).includes(e.requestId)) return next(e)

    const { Box, Button } = $.ui.resolve(e)
    const isPinned = (await read($, pinned)).includes(e.requestId)

    return (
      <Box flexDirection="column">
        {await next(e)}
        <Box justifyContent="flex-end" paddingRight={2}>
          <Button key="pin" plain dimColor={!isPinned} onPress={() => togglePin($, e.requestId)}>
            {isPinned ? '📌 Pinned' : '📌 Pin'}
          </Button>
        </Box>
      </Box>
    )
  })

  on('command.run', { command: 'pin' }, async ($, e) => {
    const [, nth, title = ''] = /^(?:(\d{1,3})(?=\s|$))?\s*([\s\S]*)$/.exec(e.args.trim()) ?? []
    const messages = await $.session.messages({ last: 4096 })
    if ('deny' in messages) return { text: `Not pinned: ${messages.deny}`, isTextDisplayOnly: true }

    const found = exchangesOf(messages)
    const exchange = found[Math.max(1, Number(nth ?? 1)) - 1]
    if (exchange === undefined) {
      return {
        text: `Not pinned: this conversation has ${found.length} answered question(s) since its last compaction.`,
        isTextDisplayOnly: true,
      }
    }

    const pin = await savePin($, exchange, title)

    return { text: `📌 Pinned: ${oneLine(pin.title, 100)}`, isTextDisplayOnly: true }
  })

  on('command.run', { command: 'pins' }, async ($, e) => {
    const words = e.args.trim().toLowerCase()
    const all = await refresh($)
    await update($, opened, () => null)
    await update($, page, () => 0)
    await update($, notice, () => '')

    if (words !== '') {
      const pins = await Promise.all(
        all.map(row => $.store.get(KEY_PREFIX + row.id) as Promise<Pin | undefined>),
      )
      const matching = new Set(
        pins
          .filter(pin =>
            pin !== undefined &&
            `${pin.title}\n${pin.question}\n${pin.answer}`.toLowerCase().includes(words))
          .map(pin => pin?.id),
      )
      await update($, rows, () => all.filter(row => matching.has(row.id)))
      await update($, notice, () => `Found by "${oneLine(words, 60)}": ${matching.size} of ${all.length}`)
    }
    await $.ui.open({ id: PANE, title: 'Pins', focus: true, closeOnEscape: true, rows: 24, columns: 70 })

    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Markdown } = $.ui.resolve(e)
    const pin = await read($, opened)
    const message = await read($, notice)
    const width = e.props.bodyColumns
    const isNarrow = width < 60
    const now = await $.clock.now()
    const sessionId = await $.session.id()

    if (pin !== null) {
      const isHere = pin.sessionId === sessionId
      const isScrollable = e.viewport?.isFullscreen !== false

      return (
        <Box flexDirection="column">
          <Box columnGap={2} flexWrap="wrap">
            <Button key="back" hotkey="b" plain autoFocus onPress={() => update($, opened, () => null)}>
              Back
            </Button>
            {(!isHere || isScrollable) && (
              <Button key="switch" hotkey="s" plain onPress={() => switchTo($, pin, isScrollable)}>
                {isHere ? (isNarrow ? 'Scroll' : 'Scroll to it') : isNarrow ? 'Switch' : 'Switch to its session'}
              </Button>
            )}
            <Button
              key="copy"
              hotkey="c"
              plain
              onPress={async press => {
                const copied = await $.ui.copy({ text: pin.answer, surface: press.surface })
                await update($, notice, () => (copied.isCopied ? 'Answer copied.' : `Not copied: ${copied.reason}`))
              }}
            >
              {isNarrow ? 'Copy' : 'Copy answer'}
            </Button>
            <Button
              key="remove"
              hotkey="d"
              plain
              dimColor
              onPress={async () => {
                await $.store.delete(KEY_PREFIX + pin.id)
                await refresh($)
                await update($, opened, () => null)
                await update($, notice, () => `Removed: ${oneLine(pin.title, 60)}`)
              }}
            >
              Remove
            </Button>
          </Box>
          {message !== '' && <Text color="warning">{message}</Text>}
          <Text dimColor>{oneLine(`${age(now - pin.createdAt)} · ${pin.cwd}`, width)}</Text>
          <Box flexDirection="column" overflowY="scroll">
            <Text bold>{`> ${pin.question}`}</Text>
            <Text> </Text>
            <Markdown text={pin.answer} />
          </Box>
        </Box>
      )
    }

    const list = await read($, rows)
    const lastPage = Math.max(0, Math.ceil(list.length / PAGE_SIZE) - 1)
    const current = Math.min(await read($, page), lastPage)
    const shown = list.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE)

    return (
      <Box flexDirection="column">
        {message !== '' && <Text color="warning">{message}</Text>}
        {list.length === 0 && message === '' && <Text dimColor>No pins yet: /pin saves the last answer.</Text>}
        {shown.map((row, index) => {
          const project = row.cwd.split('/').pop() ?? row.cwd
          const place = row.sessionId === sessionId ? 'this session' : project
          const when = `${age(now - row.createdAt).padStart(4)}  `
          const tail = isNarrow ? '' : ` · ${oneLine(place, 24)}`

          return (
            <Button key={row.id} hotkey={String(index + 1)} plain onPress={() => openPin($, row.id)}>
              <Text dimColor>{when}</Text>
              {oneLine(row.title, Math.max(10, width - when.length - tail.length - 5))}
              <Text dimColor>{tail}</Text>
            </Button>
          )
        })}
        {lastPage > 0 && (
          <Box gap={2}>
            <Button key="previous" hotkey="p" plain onPress={() => update($, page, () => Math.max(0, current - 1))}>
              Newer
            </Button>
            <Button key="next" hotkey="n" plain onPress={() => update($, page, () => Math.min(lastPage, current + 1))}>
              Older
            </Button>
            <Text dimColor>{`${current + 1}/${lastPage + 1}`}</Text>
          </Box>
        )}
      </Box>
    )
  })
}
