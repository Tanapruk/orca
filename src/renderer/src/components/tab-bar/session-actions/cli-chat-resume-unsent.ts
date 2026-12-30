import type { ConfirmationDialogContextValue } from '@/lib/confirmation/confirmation-dialog-context'
import { useAppStore } from '@/store/index'
import { translate } from '@/i18n/i18n'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { moveStructuredAgentLaunchDraft } from '@/lib/agent-session/launch/structured-agent-session-launch-draft'
import {
  appendNativeChatDraftCache,
  readNativeChatDraftCache
} from '@/store/native-chat/drafts/native-chat-draft-views'
import { structuredAgentSessionDraftScopeKey } from '@/store/native-chat/drafts/native-chat-draft-scope'
import { toHostSessionPaneKey } from '#shared/workspace-layout/terminal-surface-id'
import { agentLabel } from '#shared/ai-vault/session-display/ai-vault-session-filters'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import {
  closingStopsAgentWork,
  readUnsentTerminalInput,
  type UnsentTerminalInput
} from '#shared/agent-session/view/unsent-terminal-input'
import {
  discardUnsentTitle,
  unsentWillBeDiscarded
} from '@/lib/agent-session/resume/unsent-terminal-loss-text'
import { stopTerminalAgentReply } from '../../terminal/tab-lifecycle/stop-terminal-agent-reply'
import type { CliChatResumeSource } from './cli-chat-resume-source'

export function cliChatResumeStopsWork(source: CliChatResumeSource): boolean {
  return closingStopsAgentWork(useAppStore.getState().agentStatusByPaneKey.get(source.paneKey))
}

async function resolveSourceTerminal(
  source: CliChatResumeSource,
  target: RuntimeClientTarget,
  signal: AbortSignal
): Promise<string> {
  const { terminal } = await callRuntimeRpc(
    target,
    'terminal.resolvePane',
    { paneKey: toHostSessionPaneKey(source.paneKey), worktreeId: source.workspaceId },
    { signal }
  )
  return terminal.handle
}

/** What the source pane's agent holds unsent, from its host's screen: the pane need not be mounted. */
async function readCliChatResumeUnsent(
  source: CliChatResumeSource,
  target: RuntimeClientTarget,
  signal: AbortSignal
): Promise<UnsentTerminalInput> {
  const terminal = await resolveSourceTerminal(source, target, signal)
  const read = await callRuntimeRpc(
    target,
    'terminal.read',
    { terminal, screen: true, limit: 1 },
    { signal }
  )
  return readUnsentTerminalInput(read.terminal)
}

type CliChatResumeStakes = { stops: boolean; loss: UnsentTerminalInput['loss']; read: boolean }

/** For a move that leaves the terminal, or whose close asks for itself. */
export const NOTHING_AT_STAKE: CliChatResumeStakes = { stops: false, loss: null, read: false }

/** The words the chat takes, read again as the person may have typed on, here or on another device,
 *  before agreeing. Null once something they were not asked about would be lost. */
export async function readCliChatResumeWords(
  source: CliChatResumeSource,
  target: RuntimeClientTarget,
  agreed: CliChatResumeStakes,
  signal: AbortSignal
): Promise<string | null> {
  if (!agreed.read) {
    return ''
  }
  const { words, loss } = await readCliChatResumeUnsent(source, target, signal)
  return loss && loss !== agreed.loss ? null : words
}

/** One question for all the move ends, asked only when it stops work or deletes unsent input. Once
 *  agreed, the reply is stopped; null keeps the terminal. */
export async function agreeToCliChatResumeLoss(
  source: CliChatResumeSource,
  target: RuntimeClientTarget,
  confirm: ConfirmationDialogContextValue,
  signal: AbortSignal
): Promise<CliChatResumeStakes | null> {
  const { loss } = await readCliChatResumeUnsent(source, target, signal)
  const stops = cliChatResumeStopsWork(source)
  if (!stops && !loss) {
    return { stops, loss, read: true }
  }
  const agreed = await confirm({
    title:
      stops || !loss
        ? translate(
            'components.native-chat.resumeInNewChat.stopTitle',
            'Stop {{agent}} in this terminal?',
            { agent: agentLabel(source.agent) }
          )
        : discardUnsentTitle(loss),
    ...(stops && loss ? { description: unsentWillBeDiscarded(loss) } : {}),
    confirmLabel: stops
      ? translate('components.native-chat.resumeInNewChat.stopAndSwitch', 'Stop and switch')
      : translate('components.native-chat.resumeInNewChat.discardAndSwitch', 'Discard and switch'),
    confirmVariant: 'destructive',
    cancelLabel: translate('common.cancel', 'Cancel'),
    initialFocus: 'cancel',
    aboveMenus: true,
    signal
  })
  if (!agreed) {
    return null
  }
  if (stops) {
    const terminal = await resolveSourceTerminal(source, target, signal)
    await stopTerminalAgentReply(
      { paneKey: source.paneKey, agent: source.agent, terminal },
      target,
      signal
    )
  }
  return { stops, loss, read: true }
}

/** The new chat's composer takes the chat view's draft, then words typed only in the terminal. */
export function moveCliChatResumeWords(
  source: CliChatResumeSource,
  sessionId: string,
  words: string
): void {
  // A chat view that was open already shows, and may have edited, what it took from the terminal.
  const taken = useAppStore.getState().nativeChatLaunchDraftByTabId[source.tabId]
  moveStructuredAgentLaunchDraft(
    {
      sessionId,
      worktreeId: source.workspaceId,
      executionHostId: source.executionHostId
    },
    source.paneKey
  )
  const scope = structuredAgentSessionDraftScopeKey(sessionId)
  const shown =
    readNativeChatDraftCache(scope).includes(words) ||
    (taken?.fromTerminal === true && taken.adopted === true && taken.text === words)
  if (words && !shown) {
    appendNativeChatDraftCache(scope, words, {
      workspaceId: source.workspaceId,
      executionHostId: source.executionHostId
    })
  }
}
