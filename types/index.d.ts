export type Pin = {
  id: string
  title: string
  question: string
  answer: string
  createdAt: number
  sessionId: string
  cwd: string
  /** The question's row in the transcript: what a jump scrolls to. */
  rowId?: string
}

/** A pin as the list shows it, without the long texts. */
export type PinRow = Pick<Pin, 'id' | 'title' | 'createdAt' | 'sessionId' | 'cwd'>

declare module 'claude-code' {
  interface PluginState {
    pins: {
      rows: Shaped<PinRow[]>
      opened: Shaped<Pin | null>
      page: Shaped<number>
      notice: Shaped<string>
    }
  }
}
