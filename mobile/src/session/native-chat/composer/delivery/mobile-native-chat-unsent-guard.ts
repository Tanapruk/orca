import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import {
  readUnsentTerminalInput,
  unshownTerminalWords
} from '../../../../../../src/shared/agent-session/view/unsent-terminal-input'
import { appendReturnedDraftText } from '../../../../../../src/shared/native-chat/input/drafts/returned-draft-text'
import { askMobileTerminalDiscard } from '../../history/MobileTerminalLossConfirm'
import { setMobileNativeChatDraftText } from '../drafts/mobile-native-chat-draft-store'
import { readMobileTerminalDraft } from './mobile-native-chat-send'
import { isMobileNativeChatInputStale } from './mobile-native-chat-stale-input'

// What each terminal was last sent from here: an agent may show it on its line again.
const lastSentTexts = new Map<string, string>()

/** A send empties the agent's input line first. Null keeps the terminal as it is; otherwise the
 *  result is told whether the send went, and gives the composer the words only the terminal showed. */
export async function admitMobileNativeChatUnsent(args: {
  client: RpcClient
  terminal: string
  scopeKey: string | null
  text: string
  seededLaunchDraft: string | null
}): Promise<((accepted: boolean) => boolean) | null> {
  const { client, terminal, scopeKey, text } = args
  // A failed or partial read stays as before: the send clears the line it can't see.
  const read = isMobileNativeChatInputStale(terminal)
    ? null
    : await readMobileTerminalDraft(client, terminal)
  const unsent = read ? readUnsentTerminalInput({ ...read, source: undefined }) : null
  if (unsent?.loss && !(await askMobileTerminalDiscard(unsent.loss))) {
    return null
  }
  const unshown = unsent
    ? unshownTerminalWords(unsent.words, [
        text,
        args.seededLaunchDraft,
        lastSentTexts.get(terminal)
      ])
    : ''
  return (accepted) => {
    if (accepted) {
      lastSentTexts.set(terminal, text)
      if (unshown && scopeKey) {
        setMobileNativeChatDraftText(scopeKey, (draft) => appendReturnedDraftText(draft, unshown))
      }
    }
    return accepted
  }
}
