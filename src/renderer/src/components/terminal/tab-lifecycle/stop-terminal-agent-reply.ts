import { stopAgentReply } from '#shared/agent-session/view/unsent-terminal-input'
import { nativeChatStopSendsSecondEscape } from '#shared/native-chat/native-chat-agent-support'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import { createAgentInterruptInference } from '@/components/terminal-pane/agent-status/input-inference/agent-interrupt-inference'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store/index'

const ESC = '\x1b'

/** Throws unless the agent reports its reply over, so its terminal is never closed on a guess. */
export async function stopTerminalAgentReply(
  pane: { paneKey: string; agent: string; terminal: string },
  target: RuntimeClientTarget,
  signal: AbortSignal
): Promise<void> {
  const { paneKey, terminal } = pane
  const status = () => useAppStore.getState().agentStatusByPaneKey.get(paneKey)
  const inference = createAgentInterruptInference({
    paneKey,
    getStatusEntry: status,
    inferInterrupt: (request) => window.api.agentStatus.inferInterrupt(request).catch(() => false)
  })
  try {
    const stopped = await stopAgentReply(
      async () => {
        const before = status() ?? null
        const keys = nativeChatStopSendsSecondEscape(pane.agent) ? [ESC, ESC] : [ESC]
        for (const text of keys) {
          await callRuntimeRpc(target, 'terminal.send', { terminal, text }, { signal })
        }
        // This Escape bypasses the pane's own input, which would have noted it.
        void inference.observeInputIntent('plain-escape', before)
      },
      status,
      () => signal.aborted
    )
    if (!stopped) {
      throw new Error('The agent did not report its reply stopped.')
    }
  } finally {
    inference.dispose()
  }
}
