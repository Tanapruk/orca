import { useCallback, useContext, useLayoutEffect, useRef } from 'react'
import {
  parseUnsentTerminalInput,
  unshownTerminalWords
} from '#shared/agent-session/view/unsent-terminal-input'
import { ConfirmationDialogContext } from '@/lib/confirmation/confirmation-dialog-context'
import { discardUnsentTitle } from '@/lib/agent-session/resume/unsent-terminal-loss-text'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'

type PtyRetry = { text: string; imagePaths?: string[] }

/** `admitUnsent` gives the words the composer takes back, or null when the send must wait for an answer. */
export type NativeChatGuardedPtySend = (
  retry: PtyRetry | undefined,
  admitUnsent: (text: string) => string | null
) => boolean

/** A send empties the agent's input line first, so what a person left there is asked about or kept. */
export function useNativeChatUnsentTerminalGuard(args: {
  send: NativeChatGuardedPtySend
  paneKey: string
  launchDraftText: string | undefined
  readTerminalDraft?: () => string | null
}): (retry?: PtyRetry) => boolean {
  const { send, paneKey, launchDraftText, readTerminalDraft } = args
  const confirm = useContext(ConfirmationDialogContext)
  const lastSentRef = useRef('')
  const guardedSendRef = useRef<(retry?: PtyRetry, agreed?: boolean) => boolean>(() => false)
  const guardedSend = useCallback(
    (retry?: PtyRetry, agreed = false): boolean => {
      let sentText = ''
      const sent = send(retry, (text) => {
        const unsent = parseUnsentTerminalInput(readTerminalDraft?.() ?? '')
        if (unsent.loss && !agreed) {
          void confirm?.({
            title: discardUnsentTitle(unsent.loss),
            confirmLabel: translate(
              'components.native-chat.unsentTerminal.discardAndSend',
              'Discard and send'
            ),
            confirmVariant: 'destructive',
            cancelLabel: translate('common.cancel', 'Cancel'),
            initialFocus: 'cancel'
          }).then((yes) => yes && guardedSendRef.current(retry, true))
          return null
        }
        sentText = text
        // Typed there since this chat view opened, so its composer never showed them.
        return unshownTerminalWords(unsent.words, [
          text,
          lastSentRef.current,
          launchDraftText,
          useAppStore.getState().agentStatusByPaneKey.get(paneKey)?.prompt
        ])
      })
      if (sent) {
        lastSentRef.current = sentText
      }
      return sent
    },
    [confirm, launchDraftText, paneKey, readTerminalDraft, send]
  )
  useLayoutEffect(() => {
    guardedSendRef.current = guardedSend
  })
  return useCallback((retry) => guardedSend(retry), [guardedSend])
}
