import type { AgentStatusEntry } from '../../agent-status/contracts/agent-status-types'
import type { RuntimeTerminalRead } from '../../terminal/runtime/runtime-terminal-contracts'

/** What an agent's input line holds that no other place can take over: closing its terminal deletes it. */
export type UnsentTerminalLoss = 'picture' | 'paste' | 'picture-and-paste' | 'text'

export type UnsentTerminalInput = { words: string; loss: UnsentTerminalLoss | null }

// Claude and Codex stand labels in for these. A narrow terminal wraps one at its spaces.
const PICTURE_LABEL = /\[Image\s+#\d+\]/g
const PASTE_LABEL = /\[Pasted\s+(?:text\s+#\d+[^\]]*|Content\s+\d+\s+chars)\](?:\s+#\d+)?/g

export function parseUnsentTerminalInput(draft: string): UnsentTerminalInput {
  const withoutPictures = draft.replace(PICTURE_LABEL, '')
  const words = withoutPictures.replace(PASTE_LABEL, '')
  const picture = withoutPictures !== draft
  const paste = words !== withoutPictures
  return {
    words: words.trim(),
    loss: picture ? (paste ? 'picture-and-paste' : 'picture') : paste ? 'paste' : null
  }
}

/** A screen its host could not show, or input it could not read in full, is a loss it can't name. */
export function readUnsentTerminalInput(
  read: Pick<RuntimeTerminalRead, 'draft' | 'draftIncomplete' | 'source'> | undefined
): UnsentTerminalInput {
  const input = parseUnsentTerminalInput(read?.draft ?? '')
  return !read || read.draftIncomplete || read.source === 'screen-unavailable'
    ? { ...input, loss: 'text' }
    : input
}

const unspaced = (text: string): string => text.replace(/\s+/g, '')

/** Words a chat send is about to clear that no `shown` text holds, or ''. Agents put a sent message
 *  back on their line when it is stopped, and break long lines, so spacing is left out. */
export function unshownTerminalWords(
  words: string,
  shown: readonly (string | null | undefined)[]
): string {
  const typed = unspaced(words)
  return typed && !shown.some((text) => text && unspaced(text).includes(typed)) ? words : ''
}

type AgentWorkStatus = Pick<AgentStatusEntry, 'state' | 'mainAgent'>

const STOP_PRESSES = 3
const STOP_WAIT_MS = 5_000
// Claude sends a message it had queued right after a stop, which starts another reply.
const STOP_SETTLE_MS = 1_000
const STOP_POLL_MS = 100

/** Stops a running reply as the person would, so the agent keeps or sends what it had queued; false
 *  when the agent never reports it over. Background commands go on until the terminal closes. */
export async function stopAgentReply(
  press: () => Promise<unknown>,
  readStatus: () => AgentWorkStatus | null | undefined,
  isCancelled: () => boolean
): Promise<boolean> {
  const replyRuns = (): boolean => {
    const status = readStatus()
    return status?.state === 'working' && status.mainAgent?.state !== 'done'
  }
  for (let presses = 0; presses < STOP_PRESSES && !isCancelled(); presses += 1) {
    if (!replyRuns()) {
      return true
    }
    await press()
    let overFor = 0
    for (let waited = 0; waited < STOP_WAIT_MS && !isCancelled(); waited += STOP_POLL_MS) {
      await new Promise((resolve) => setTimeout(resolve, STOP_POLL_MS))
      overFor = replyRuns() ? 0 : overFor + STOP_POLL_MS
      if (overFor >= STOP_SETTLE_MS) {
        return true
      }
    }
  }
  return false
}

/** Whether closing the agent's terminal stops a reply, a question to the person, or background work. */
export function closingStopsAgentWork(
  status: Pick<AgentStatusEntry, 'state'> | null | undefined
): boolean {
  return status != null && status.state !== 'done'
}
