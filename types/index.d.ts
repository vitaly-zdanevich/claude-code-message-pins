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
  /** The row that ends the answer: the one with the button. */
  answerId?: string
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
      /** The rows that end an answer of this conversation. */
      answers: Shaped<string[]>
      /** Those of them, of any session, that have a pin. */
      pinned: Shaped<string[]>
    }
  }
}
