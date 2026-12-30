import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const rawArgs = process.argv.slice(2)
const isTuiChild = rawArgs[0] === '--tui-child'
const parentPid = isTuiChild
  ? Number(rawArgs[1] || process.pid)
  : Number(process.env.CHECK_AGY_PID || process.pid)
const args = isTuiChild ? rawArgs.slice(2) : rawArgs

const BIN_DIR = import.meta.dirname
const CONFIG_PATH = join(BIN_DIR, 'config.json')

function readHarnessConfig() {
  try {
    if (existsSync(CONFIG_PATH)) {
      return JSON.parse(readFileSync(CONFIG_PATH, 'utf8'))
    }
  } catch {}
  return {}
}

const harnessCfg = readHarnessConfig()
const scenarioPath = harnessCfg.scenarioPath || ''
const eventsPath = harnessCfg.eventsPath || ''
const startsPath = harnessCfg.startsPath || ''
const stateDir = harnessCfg.stateDir || BIN_DIR
const credHelper = harnessCfg.credHelper || ''
const hostHome = harnessCfg.hostHome || process.env.HOME || process.env.USERPROFILE || ''

function readScenario() {
  try {
    if (scenarioPath && existsSync(scenarioPath)) {
      return JSON.parse(readFileSync(scenarioPath, 'utf8'))
    }
  } catch {}
  return { caseName: 'default', agyVersion: '1.6.5', accounts: {} }
}

function argValue(flag) {
  const eq = args.find((a) => a.startsWith(`${flag}=`))
  if (eq) return eq.slice(flag.length + 1)
  const idx = args.indexOf(flag)
  return idx !== -1 ? args[idx + 1] : undefined
}

const envHome =
  process.platform === 'win32'
    ? process.env.USERPROFILE || process.env.HOME || ''
    : process.env.HOME || process.env.USERPROFILE || ''
const forceFile = process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE === '1'
const cliDir = join(envHome, '.gemini', 'antigravity-cli')
const geminiDir = argValue('--gemini-dir') || join(envHome, '.gemini')
const appDataArg = argValue('--app-data-dir')
const appDataDir = appDataArg
  ? resolve(geminiDir, appDataArg)
  : cliDir

function resolveFileTokenPath() {
  const unifiedFlag =
    existsSync(join(cliDir, 'antigravity-oauth-token-unified-session')) ||
    existsSync(join(envHome, '.gemini', 'antigravity-unified-session'))
  return join(cliDir, unifiedFlag ? 'antigravity-oauth-token-unified' : 'antigravity-oauth-token')
}

function readRawCredentialText() {
  try {
    if (forceFile) {
      const p = resolveFileTokenPath()
      return existsSync(p) ? readFileSync(p, 'utf8') : null
    }
    if (process.platform === 'darwin') {
      const r = spawnSync(
        '/usr/bin/security',
        ['find-generic-password', '-s', 'gemini', '-a', 'antigravity', '-w'],
        { encoding: 'utf8', timeout: 5000 }
      )
      if (r.status !== 0) return null
      const raw = (r.stdout || '').trim()
      if (raw.startsWith('go-keyring-base64:')) {
        return Buffer.from(raw.slice('go-keyring-base64:'.length), 'base64').toString('utf8')
      }
      return raw
    }
    if (process.platform === 'win32' && credHelper) {
      const r = spawnSync(credHelper, ['read', 'gemini:antigravity'], {
        encoding: 'utf8',
        timeout: 5000
      })
      if (r.status !== 0) return null
      return r.stdout || null
    }
    const p = resolveFileTokenPath()
    return existsSync(p) ? readFileSync(p, 'utf8') : null
  } catch {
    return null
  }
}

function parseCredentialMeta(rawText) {
  if (!rawText) {
    return {
      present: false,
      account: 'none',
      email: null,
      authMethod: 'consumer',
      expiry: null,
      expired: false,
      accessTag: null,
      parsed: null
    }
  }
  try {
    const obj = JSON.parse(rawText)
    let sub = null
    let email = typeof obj.id_token_email === 'string' ? obj.id_token_email : null
    const idToken = obj.id_token || obj.token?.id_token
    if (typeof idToken === 'string') {
      const parts = idToken.split('.')
      if (parts.length === 3) {
        const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
        if (typeof claims.sub === 'string' && claims.sub) sub = claims.sub
        if (!email && typeof claims.email === 'string') email = claims.email
      }
    }
    const account = sub || (email ? email.split('@')[0] : 'unknown')
    const authMethod = typeof obj.auth_method === 'string' ? obj.auth_method : 'consumer'
    const expiry = typeof obj.token?.expiry === 'string' ? obj.token.expiry : null
    const expired = expiry ? Date.parse(expiry) < Date.now() : false
    const accessToken = typeof obj.token?.access_token === 'string' ? obj.token.access_token : ''
    const accessTag = accessToken ? accessToken.replace(/^synthetic-/, '') : null
    return { present: true, account, email, authMethod, expiry, expired, accessTag, parsed: obj }
  } catch {
    return {
      present: true,
      account: 'error',
      email: null,
      authMethod: 'consumer',
      expiry: null,
      expired: false,
      accessTag: null,
      parsed: null
    }
  }
}

function sanitizeArgs(argv) {
  return argv.map((a) => {
    if (a.includes('antigravity-usage') && a.endsWith('usage.log')) {
      return '<private>/usage.log'
    }
    if (a.startsWith('--log-file=')) {
      const p = a.slice('--log-file='.length)
      return p.includes('antigravity-usage') ? '--log-file=<private>/usage.log' : a
    }
    return a
  })
}

const usageIdx = args.indexOf('usage')
const isVersion = args.includes('--version') || args.includes('-v')
const isUsage = usageIdx !== -1 || args.includes('/usage')
const isAcp = args.includes('acp')
const mode = isVersion ? 'version' : isUsage ? 'usage' : isAcp ? 'acp' : 'tui'

const startupCred = isVersion
  ? { present: false, account: 'n/a', email: null, authMethod: 'consumer', expiry: null, expired: false, accessTag: null, parsed: null }
  : parseCredentialMeta(readRawCredentialText())
const startupAccount = startupCred.account
const homeIsPrivate = Boolean(envHome && envHome.includes('antigravity-usage'))

const runId = `agy-${parentPid}-${randomUUID().slice(0, 8)}`
let seq = 0

function appendJsonl(path, entry) {
  if (!path) return
  try {
    mkdirSync(dirname(path), { recursive: true })
    appendFileSync(path, `${JSON.stringify(entry)}\n`)
  } catch {}
}

function logEvent(event, extra = {}) {
  appendJsonl(eventsPath, {
    ts: new Date().toISOString(),
    ms: Date.now(),
    id: `${runId}#${++seq}`,
    pid: parentPid,
    mode,
    account: startupAccount,
    forceFile,
    homeIsPrivate,
    event,
    ...extra
  })
}

const initialScenario = readScenario()
const reportedVersion = initialScenario.agyVersion || '1.6.5'

appendJsonl(startsPath, {
  ts: new Date().toISOString(),
  ms: Date.now(),
  pid: parentPid,
  ppid: process.ppid,
  mode,
  argv: sanitizeArgs(args),
  forceFile,
  homeIsPrivate,
  account: startupAccount,
  accessTag: startupCred.accessTag,
  version: reportedVersion
})

if (isVersion) {
  process.stdout.write(`${reportedVersion}\n`)
  process.exit(0)
}

logEvent('start', {
  argv: sanitizeArgs(args),
  isTuiChild,
  accessTag: startupCred.accessTag,
  expired: startupCred.expired,
  paneKey: process.env.ORCA_PANE_KEY || null
})

process.on('exit', (code) => logEvent('exit', { code }))
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(sig, () => {
    logEvent('signal', { signal: sig })
    process.exit(0)
  })
}

const MODEL_NAMES = {
  'gemini-4-neon': 'Gemini 4 Neon',
  'gemini-3-flash': 'Gemini 3 Flash',
  'claude-sonnet-4-6': 'Claude Sonnet 4.6',
  'gpt-5.2': 'GPT 5.2'
}
const DEFAULT_MODELS = ['gemini-4-neon', 'gemini-3-flash', 'claude-sonnet-4-6', 'gpt-5.2']

function quotaGroupOf(model) {
  const id = String(model || '').trim()
  if (/^(?:google\/)?(?:gemini|gemma)-|^tab_/i.test(id)) return 'gemini'
  if (/^(?:anthropic\/|openai\/)?(?:claude-|gpt-|o[134](?:-|$))/i.test(id)) return '3p'
  return 'all'
}

function getAccountCfg() {
  const sc = readScenario()
  const cfg = sc.accounts?.[startupAccount] || {
    models: DEFAULT_MODELS,
    defaultModel: 'gemini-4-neon',
    resumeMode: 'ok'
  }
  return { scenario: sc, cfg }
}

function formatResetIn(cfg) {
  if (typeof cfg.quotaResetAtMs === 'number' && Number.isFinite(cfg.quotaResetAtMs)) {
    const diffSec = Math.max(60, Math.round((cfg.quotaResetAtMs - Date.now()) / 1000))
    const h = Math.floor(diffSec / 3600)
    const m = Math.floor((diffSec % 3600) / 60)
    const s = diffSec % 60
    return `${h}h${m}m${s}s`
  }
  return cfg.quotaResetIn || '4h0m0s'
}

function findLogFileBeforeUsage() {
  const limit = usageIdx !== -1 ? usageIdx : args.length
  for (let i = 0; i < limit; i++) {
    if (args[i] === '--log-file' && i + 1 < limit) return args[i + 1]
    if (args[i].startsWith('--log-file=')) return args[i].slice('--log-file='.length)
  }
  return null
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 1. USAGE mode
if (isUsage) {
  ;(async () => {
    const { cfg } = getAccountCfg()
    const logFilePath = findLogFileBeforeUsage()
    const startedMs = Date.now()

    if (forceFile && cfg.usageDelayMs > 0) {
      try {
        mkdirSync(stateDir, { recursive: true })
        writeFileSync(
          join(stateDir, 'check-in-flight.json'),
          JSON.stringify({ ts: new Date().toISOString(), ms: startedMs, account: startupAccount, pid: parentPid })
        )
      } catch {}
      logEvent('usage/delay_start', { delayMs: cfg.usageDelayMs })
      await sleep(cfg.usageDelayMs)
      logEvent('usage/delay_end', { elapsedMs: Date.now() - startedMs })
    }

    let helperPid = null
    if (forceFile && cfg.spawnHelperOnUsage && process.platform === 'win32') {
      const helperExe = join(BIN_DIR, 'sleep-helper.exe')
      const helperLog = join(stateDir, 'helper-pids.jsonl')
      if (existsSync(helperExe)) {
        const child = spawn(helperExe, ['120', helperLog], {
          stdio: 'ignore',
          windowsHide: true
        })
        helperPid = child.pid ?? null
        child.unref()
        const waitEnd = Date.now() + 3000
        while (Date.now() < waitEnd) {
          if (existsSync(helperLog) && readFileSync(helperLog, 'utf8').includes(`"pid":${helperPid}`)) {
            break
          }
          await sleep(40)
        }
        logEvent('usage/helper_spawned', { helperPid })
      }
    }

    let renewed = false
    if (forceFile && startupCred.expired && startupCred.parsed && cfg.renewExpired !== false) {
      const tokenPath = resolveFileTokenPath()
      const updated = JSON.parse(JSON.stringify(startupCred.parsed))
      updated.token = {
        ...(updated.token || {}),
        access_token: `synthetic-${startupAccount}-renewed`,
        refresh_token: `refresh-${startupAccount}-renewed`,
        expiry: '2035-01-01T00:00:00Z'
      }
      writeFileSync(tokenPath, JSON.stringify(updated), { mode: 0o600 })
      renewed = true
      logEvent('usage/renewed', {
        account: startupAccount,
        newTag: `${startupAccount}-renewed`,
        newExpiry: '2035-01-01T00:00:00Z'
      })
    }

    const logEmail = cfg.logEmailOverride ?? startupCred.email ?? `${startupAccount}@example.invalid`
    const logAuthMethod = cfg.logAuthMethodOverride ?? startupCred.authMethod ?? 'consumer'
    if (logFilePath) {
      mkdirSync(dirname(logFilePath), { recursive: true })
      const line = `I1230 10:00:00.000000 12345 server_oauth.go:314] applyAuthResult: email=${logEmail}, authMethod=${logAuthMethod}, quotaProject=\n`
      writeFileSync(logFilePath, line)
    }

    const defRem = typeof cfg.usageRemainingFraction === 'number' ? cfg.usageRemainingFraction : 0.9
    const gem5h = typeof cfg.gemini5hRemaining === 'number' ? cfg.gemini5hRemaining : defRem
    const gemWk = typeof cfg.geminiWeeklyRemaining === 'number' ? cfg.geminiWeeklyRemaining : defRem
    const tp5h = typeof cfg.tp5hRemaining === 'number' ? cfg.tp5hRemaining : 0.9
    const tpWk = typeof cfg.tpWeeklyRemaining === 'number' ? cfg.tpWeeklyRemaining : 0.9
    const gemReset =
      cfg.geminiResetTime ||
      (typeof cfg.quotaResetAtMs === 'number' ? new Date(cfg.quotaResetAtMs).toISOString() : null) ||
      new Date(Date.now() + 4 * 3600 * 1000).toISOString()
    const tpReset = cfg.tpResetTime || new Date(Date.now() + 4 * 3600 * 1000).toISOString()

    logEvent('usage', {
      gem5h,
      gemWk,
      tp5h,
      tpWk,
      gemReset,
      logWritten: Boolean(logFilePath),
      logEmail,
      logAuthMethod,
      renewed,
      helperPid
    })

    process.stdout.write(
      `${JSON.stringify({
        status: 'SUCCESS',
        command: {
          name: 'usage',
          data: {
            groups: [
              {
                name: 'Gemini',
                buckets: [
                  { id: 'gemini-5h', name: '5h', window: '5h', remaining_fraction: gem5h, reset_time: gemReset },
                  { id: 'gemini-weekly', name: 'Weekly', window: 'weekly', remaining_fraction: gemWk, reset_time: gemReset }
                ]
              },
              {
                name: 'Claude / GPT',
                buckets: [
                  { id: '3p-5h', name: '5h', window: '5h', remaining_fraction: tp5h, reset_time: tpReset },
                  { id: '3p-weekly', name: 'Weekly', window: 'weekly', remaining_fraction: tpWk, reset_time: tpReset }
                ]
              }
            ]
          }
        }
      })}\n`
    )
    process.exit(0)
  })()
} else if (isAcp) {
  // 2. ACP mode (Chat & Orchestration Worker)
  const sessions = new Map()

  function makeModelPayload(availableIds, currentId) {
    return {
      models: {
        availableModels: availableIds.map((id) => ({ modelId: id, name: MODEL_NAMES[id] || id })),
        currentModelId: currentId
      },
      configOptions: [
        {
          id: 'mode',
          category: 'mode',
          name: 'Permission mode',
          type: 'select',
          currentValue: 'default',
          options: [{ value: 'default', name: 'Default' }]
        },
        {
          id: 'model',
          category: 'model',
          name: 'Model',
          type: 'select',
          currentValue: currentId,
          options: availableIds.map((id) => ({ value: id, name: MODEL_NAMES[id] || id }))
        }
      ]
    }
  }

  function readTranscriptContext(sessionId, needle) {
    for (const dir of [appDataDir, cliDir]) {
      const p = join(dir, 'brain', sessionId, '.system_generated', 'logs', 'transcript.jsonl')
      if (existsSync(p)) {
        try {
          const text = readFileSync(p, 'utf8')
          const lines = text.trim().split('\n').filter(Boolean)
          return { exists: true, stepCount: lines.length, hasNeedle: needle ? text.includes(needle) : false }
        } catch {}
      }
    }
    return { exists: false, stepCount: 0, hasNeedle: false }
  }

  function writeTranscriptTurn(sessionId, userText, assistantText, model) {
    const state = sessions.get(sessionId) || { stepIndex: 0 }
    const userStep = state.stepIndex++
    const modelStep = state.stepIndex++
    const nowIso = new Date().toISOString()
    const lines = [
      JSON.stringify({
        step_index: userStep,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        content: `<USER_REQUEST>\n${userText}\n</USER_REQUEST>`,
        created_at: nowIso
      }),
      JSON.stringify({
        step_index: modelStep,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        content: assistantText,
        model,
        created_at: nowIso
      })
    ]
    for (const dir of new Set([appDataDir, cliDir])) {
      try {
        const logsDir = join(dir, 'brain', sessionId, '.system_generated', 'logs')
        mkdirSync(logsDir, { recursive: true })
        appendFileSync(join(logsDir, 'transcript.jsonl'), `${lines.join('\n')}\n`)
        const convDir = join(dir, 'conversations')
        mkdirSync(convDir, { recursive: true })
        const dbPath = join(convDir, `${sessionId}.db`)
        if (!existsSync(dbPath)) writeFileSync(dbPath, '')
      } catch {}
    }
  }

  const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`)
  const reply = (id, result) => send({ jsonrpc: '2.0', id, result })
  const fail = (id, code, message, data) =>
    send({ jsonrpc: '2.0', id, error: { code, message, ...(data !== undefined ? { data } : {}) } })
  const notify = (method, params) => send({ jsonrpc: '2.0', method, params })

  function extractPromptText(params) {
    const prompt = params?.prompt
    if (typeof prompt === 'string') return prompt
    if (Array.isArray(prompt)) {
      return prompt
        .map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
        .filter(Boolean)
        .join('\n')
    }
    return ''
  }

  createInterface({ input: process.stdin }).on('line', async (raw) => {
    const line = raw.trim()
    if (!line) return
    let frame
    try {
      frame = JSON.parse(line)
    } catch {
      return
    }
    const { id, method, params } = frame
    if (!method) return
    const { scenario, cfg } = getAccountCfg()

    if (method === 'initialize') {
      logEvent('initialize', { caseName: scenario.caseName })
      reply(id, {
        protocolVersion: 1,
        agentInfo: { name: 'Antigravity ACP Server', version: reportedVersion },
        agentCapabilities: {
          loadSession: true,
          sessionCapabilities: { resume: {}, list: {} },
          _meta: { antigravity: { systemPrompt: { append: true } } }
        }
      })
      return
    }
    if (method === 'session/list') {
      reply(id, { sessions: [] })
      return
    }
    if (method === 'session/new') {
      const sessionId = `syn-${startupAccount}-${randomUUID().slice(0, 8)}`
      const models = cfg.models || DEFAULT_MODELS
      const current = cfg.defaultModel || models[0]
      sessions.set(sessionId, { model: current, stepIndex: 0, turns: 0 })
      logEvent('session/new', { caseName: scenario.caseName, sessionId, currentModelId: current })
      reply(id, { sessionId, ...makeModelPayload(models, current) })
      return
    }
    if (method === 'session/resume' || method === 'session/load') {
      const sessionId = params?.sessionId || `syn-${startupAccount}-${randomUUID().slice(0, 8)}`
      const models = cfg.models || DEFAULT_MODELS
      const current = cfg.defaultModel || models[0]
      if (!sessions.has(sessionId)) {
        sessions.set(sessionId, { model: current, stepIndex: 0, turns: 0 })
      } else {
        sessions.get(sessionId).model = current
      }
      logEvent(method, { caseName: scenario.caseName, sessionId, currentModelId: current })
      reply(id, makeModelPayload(models, current))
      return
    }
    if (method === 'session/set_model' || method === 'session/set_config_option') {
      const sessionId = params?.sessionId
      const configId = method === 'session/set_config_option' ? params?.configId : 'model'
      const value = method === 'session/set_config_option' ? params?.value : params?.modelId
      const state = sessions.get(sessionId)
      if (state && configId === 'model' && value) state.model = value
      const models = cfg.models || DEFAULT_MODELS
      const current = state?.model || value || cfg.defaultModel || models[0]
      const payload = makeModelPayload(models, current)
      reply(id, method === 'session/set_config_option' ? { configOptions: payload.configOptions } : {})
      return
    }
    if (method === 'session/prompt') {
      const sessionId = params?.sessionId
      const state = sessions.get(sessionId) || { model: cfg.defaultModel || 'gemini-4-neon', stepIndex: 0, turns: 0 }
      state.turns += 1
      sessions.set(sessionId, state)
      const promptText = extractPromptText(params)
      const modelGroup = quotaGroupOf(state.model)
      const groupAllowed = !cfg.quotaOnlyGroup || cfg.quotaOnlyGroup === modelGroup
      const triggerPattern = cfg.quotaTrigger || ''
      const hitLimit =
        groupAllowed &&
        (cfg.alwaysQuotaLimit === true ||
          (triggerPattern && promptText.includes(triggerPattern)) ||
          (typeof cfg.quotaLimitOnTurn === 'number' && state.turns >= cfg.quotaLimitOnTurn))

      const contextNeedle = scenario.contextNeedle || 'CTX-'
      const tx = readTranscriptContext(sessionId, contextNeedle)
      if (tx.stepCount > state.stepIndex) state.stepIndex = tx.stepCount
      const hasPriorContext = promptText.includes(contextNeedle) || tx.hasNeedle

      logEvent('session/prompt', {
        caseName: scenario.caseName,
        sessionId,
        model: state.model,
        modelGroup,
        turn: state.turns,
        hitLimit,
        hasPriorContext,
        transcriptExists: tx.exists,
        promptPreview: promptText.slice(0, 200)
      })

      if (hitLimit) {
        if (cfg.quotaDelayMs > 0) await sleep(cfg.quotaDelayMs)
        const resetSpec = formatResetIn(cfg)
        if (scenario.writeRefusalTranscript) {
          writeTranscriptTurn(sessionId, promptText, 'Quota refused', state.model)
        }
        const notice = `\n\u26a0 Individual quota reached. Please upgrade your subscription to increase your limits. Resets in ${resetSpec}.\n`
        logEvent('session/quota_refusal', { sessionId, model: state.model, modelGroup, resetSpec })
        notify('session/update', {
          sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            messageId: `step-${state.stepIndex + 1}`,
            content: { type: 'text', text: notice }
          }
        })
        reply(id, { stopReason: 'end_turn' })
        return
      }

      const acctLabel = `Account ${startupAccount.toUpperCase()}`
      const replyText = `Reply from ${acctLabel} on ${state.model} (session ${sessionId}, priorContext=${hasPriorContext}).`
      notify('session/update', {
        sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: `step-${state.stepIndex + 1}`,
          content: { type: 'text', text: replyText }
        }
      })
      writeTranscriptTurn(sessionId, promptText, replyText, state.model)
      reply(id, { stopReason: 'end_turn' })
      return
    }
    if (method === 'session/cancel' || method === 'session/close') {
      logEvent(method, { sessionId: params?.sessionId })
      if (id !== undefined) reply(id, {})
      return
    }
    if (id !== undefined) fail(id, -32601, `Method not found: ${method}`)
  })
  process.stdin.on('end', () => {
    logEvent('stdin_end')
    process.exit(0)
  })
} else {
  // 3. Interactive TUI mode (Case 2a: Terminal)
  const resumeArg = argValue('--conversation') || argValue('--resume') || argValue('-r')
  const convId = resumeArg || randomUUID()
  const model = argValue('--model') || argValue('-model') || 'gemini-4-neon'
  const hookHome = envHome || hostHome
  const hooksJsonPath = join(hookHome, '.gemini', 'config', 'hooks.json')
  const paneKey = process.env.ORCA_PANE_KEY || null
  const tuiTranscriptPath = join(cliDir, 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl')

  function appendTuiTranscript(userText) {
    try {
      mkdirSync(dirname(tuiTranscriptPath), { recursive: true })
      const entry = JSON.stringify({
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        content: `<USER_REQUEST>\n${userText}\n</USER_REQUEST>`,
        created_at: new Date().toISOString()
      })
      appendFileSync(tuiTranscriptPath, `${entry}\n`)
      const presenceDir = join(cliDir, 'presence')
      mkdirSync(presenceDir, { recursive: true })
      writeFileSync(join(presenceDir, `${convId}.lock`), `${parentPid}\n`)
    } catch {}
  }

  function runAgyHook(eventName, payloadObj) {
    const results = []
    let hookCount = 0
    if (existsSync(hooksJsonPath)) {
      try {
        const cfg = JSON.parse(readFileSync(hooksJsonPath, 'utf8'))
        const payload = JSON.stringify({ transcript_path: tuiTranscriptPath, ...payloadObj })
        for (const bundle of Object.values(cfg || {})) {
          const entries = bundle?.[eventName]
          if (!Array.isArray(entries)) continue
          for (const h of entries) {
            if (h?.type === 'command' && typeof h.command === 'string' && h.command.trim()) {
              hookCount += 1
              const cmd = h.command.replace(/ORCA_HOOK_AGENT_PID="\$\{PPID:-\}"/g, `ORCA_HOOK_AGENT_PID="${parentPid}"`)
              const r =
                process.platform === 'win32'
                  ? spawnSync('cmd.exe', ['/d', '/s', '/c', cmd], {
                      input: payload,
                      encoding: 'utf8',
                      timeout: 5000,
                      env: { ...process.env, ORCA_HOOK_AGENT_PID: String(parentPid) }
                    })
                  : spawnSync('/bin/sh', ['-c', cmd], {
                      input: payload,
                      encoding: 'utf8',
                      timeout: 5000,
                      env: { ...process.env, ORCA_HOOK_AGENT_PID: String(parentPid) }
                    })
              results.push({ status: r.status, stderr: (r.stderr || '').slice(0, 200) })
            }
          }
        }
      } catch (e) {
        results.push({ error: String(e) })
      }
    }
    logEvent('tui/hook', { eventName, convId, hookCount, results, paneKey })
  }

  logEvent('tui/start', { convId, resumed: Boolean(resumeArg), model, paneKey })
  process.stdout.write(
    `\x1b[?2004h\n────────────\n> \n────────────\n? for shortcuts\nAGY_TUI_READY account=${startupAccount} conv=${convId} resumed=${Boolean(resumeArg)}\n`
  )

  const initialPrompt = argValue('--prompt-interactive') || argValue('-i') || (resumeArg ? 'resumed' : 'ready')
  appendTuiTranscript(initialPrompt)
  runAgyHook('PreInvocation', { conversation_id: convId, model, lastUserInput: initialPrompt })
  runAgyHook('Stop', { conversation_id: convId, model, fullyIdle: true, terminationReason: 'COMPLETE' })

  const rl = createInterface({ input: process.stdin })
  let turnNum = 0
  rl.on('line', (raw) => {
    const text = raw.replace(/\x1b\[200~|\x1b\[201~/g, '').trim()
    if (!text) return
    turnNum += 1
    const { cfg } = getAccountCfg()
    const hitLimit =
      cfg.tuiAlwaysQuotaLimit === true ||
      (cfg.tuiQuotaTrigger && text.includes(cfg.tuiQuotaTrigger)) ||
      text.includes('TRIGGER_LIMIT')
    logEvent('tui/prompt', { convId, resumed: Boolean(resumeArg), turn: turnNum, model, text: text.slice(0, 200), hitLimit, paneKey })

    runAgyHook('PreInvocation', { conversation_id: convId, model, lastUserInput: text })
    setTimeout(() => {
      if (hitLimit) {
        const resetSpec = formatResetIn(cfg)
        const errMsg = `Individual quota reached. Please upgrade your subscription to increase your limits. Resets in ${resetSpec}.`
        logEvent('tui/quota_refusal', { convId, model, resetSpec, paneKey })
        process.stdout.write(`\n\u26a0 ${errMsg}\n`)
        runAgyHook('Stop', {
          conversation_id: convId,
          model,
          fullyIdle: true,
          terminationReason: 'ERROR',
          error: errMsg
        })
      } else {
        process.stdout.write(`TUI_REPLY account=${startupAccount} conv=${convId} text=${text}\n`)
        runAgyHook('Stop', {
          conversation_id: convId,
          model,
          fullyIdle: true,
          terminationReason: 'COMPLETE'
        })
      }
    }, 300)
  })
  rl.on('close', () => {
    logEvent('tui/stdin_close', { convId, paneKey })
    process.exit(0)
  })
}
