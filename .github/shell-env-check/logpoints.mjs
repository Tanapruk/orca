import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, relative, sep } from 'node:path'

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_MAP = new Map([...B64].map((c, i) => [c, i]))

function decodeVlq(str, idx) {
  let result = 0
  let shift = 0
  let cont = true
  while (cont && idx < str.length) {
    const digit = B64_MAP.get(str[idx++])
    if (digit === undefined) break
    cont = (digit & 32) !== 0
    result += (digit & 31) << shift
    shift += 5
  }
  const neg = (result & 1) === 1
  result >>= 1
  return [neg ? -result : result, idx]
}

function findGeneratedPositions(mapObj, sourceIdx, targetOrigLine) {
  const mappings = mapObj.mappings || ''
  const lines = mappings.split(';')
  let src = 0
  let origLine = 0
  let origCol = 0
  const hits = []
  for (let genLine = 0; genLine < lines.length; genLine++) {
    const line = lines[genLine]
    if (!line) continue
    let genCol = 0
    const segs = line.split(',')
    for (const seg of segs) {
      if (!seg) continue
      let i = 0
      let d
      ;[d, i] = decodeVlq(seg, i)
      genCol += d
      if (i >= seg.length) continue
      ;[d, i] = decodeVlq(seg, i)
      src += d
      ;[d, i] = decodeVlq(seg, i)
      origLine += d
      ;[d, i] = decodeVlq(seg, i)
      origCol += d
      if (src === sourceIdx && origLine === targetOrigLine) {
        hits.push({ lineNumber: genLine, columnNumber: genCol, origCol })
      }
    }
  }
  return hits
}

function walkJsMaps(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) walkJsMaps(full, out)
    else if (name.endsWith('.js.map')) out.push(full)
  }
  return out
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function getSourceLines(mapObj, idx, mapFile) {
  const content = mapObj.sourcesContent?.[idx]
  if (typeof content === 'string') return content.split(/\r?\n/)
  const srcPath = mapObj.sources?.[idx]
  if (!srcPath) return null
  const candidate = join(mapFile, '..', srcPath)
  if (existsSync(candidate)) return readFileSync(candidate, 'utf8').split(/\r?\n/)
  return null
}

export function locateMainLogpoints(outMainDir) {
  const maps = walkJsMaps(outMainDir)
  const specs = [
    { key: 'shellRevFn', file: 'login-shell-environment.ts', match: (l) => l.includes('return cacheRevision') },
    { key: 'shellStart', file: 'login-shell-environment.ts', match: (l) => l.includes('const startedAt = Date.now()') },
    { key: 'shellBefore', file: 'login-shell-environment.ts', match: (l) => l.includes('const rank = result.status') },
    { key: 'shellReplace', file: 'login-shell-environment.ts', match: (l) => l.includes('entry.last = result') },
    { key: 'switchEnvRev', file: 'automatic-antigravity-account-switch.ts', match: (l) => l.includes('const envRev = hostShellEnvironmentRevision()') },
    { key: 'switchStart', file: 'automatic-antigravity-account-switch.ts', match: (l) => l.includes('const snapshot = await bound(') },
    { key: 'afterLaunchEnv', file: 'automatic-antigravity-account-switch.ts', match: (l) => l.includes('if (!snapshot || !env || !stillValid())') },
    { key: 'switchStopEarly', file: 'automatic-antigravity-account-switch.ts', match: (l) => l.includes("input.stop?.(!snapshot || !env ? 'could-not-check' : 'person_or_newer_work')") },
    { key: 'switchStopMid', file: 'automatic-antigravity-account-switch.ts', match: (l) => l.includes("return run.settle(input.stop?.('person_or_newer_work'))") },
    { key: 'preCommit', file: 'automatic-antigravity-switch-commit.ts', match: (l) => l.includes('const at = deps.now()') }
  ]

  const found = Object.fromEntries(specs.map((s) => [s.key, []]))
  let loginShellHasComparator = null

  for (const mapFile of maps) {
    let mapObj
    try {
      mapObj = JSON.parse(readFileSync(mapFile, 'utf8'))
    } catch {
      continue
    }
    const sources = mapObj.sources || []
    const jsFile = mapFile.slice(0, -4)
    if (!existsSync(jsFile)) continue
    let jsLines = null
    const relChunk = relative(outMainDir, jsFile).split(sep).join('/')
    // Skip daemon/orcad-only bundles if we only want Electron main? No, set on all main chunks matching urlRegex.
    const urlRegex = `${escapeRegex(basename(jsFile))}$`

    for (const spec of specs) {
      for (let idx = 0; idx < sources.length; idx++) {
        const src = String(sources[idx] || '').replaceAll('\\', '/')
        if (!src.endsWith(`/${spec.file}`) && src !== spec.file) continue
        const lines = getSourceLines(mapObj, idx, mapFile)
        if (!lines) continue
        if (spec.file === 'login-shell-environment.ts' && loginShellHasComparator === null) {
          loginShellHasComparator = lines.some((l) => l.includes('sameShellEnvironment'))
        }
        for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
          if (!spec.match(lines[lineIdx])) continue
          const positions = findGeneratedPositions(mapObj, idx, lineIdx)
          if (!positions.length) continue
          const pos = positions[0]
          if (!jsLines) jsLines = readFileSync(jsFile, 'utf8').split(/\r?\n/)
          const snippet = (jsLines[pos.lineNumber] || '').slice(pos.columnNumber, pos.columnNumber + 140)
          found[spec.key].push({
            relChunk,
            urlRegex,
            lineNumber: pos.lineNumber,
            columnNumber: pos.columnNumber,
            origLine: lineIdx + 1,
            snippet
          })
          // Only take first matching line per file except switchStopMid which may appear multiple times
          if (spec.key !== 'switchStopMid') break
        }
      }
    }
  }

  // Extract minified cacheRevision identifier from shellRevFn
  let cacheRevVar = null
  for (const h of found.shellRevFn) {
    const m = h.snippet.match(/return\s+([A-Za-z_$][\w$]*)/)
    if (m) {
      cacheRevVar = m[1]
      break
    }
  }

  // Extract minified envRev var and hostShellEnvironmentRevision() call from switchEnvRev
  let envRevVar = null
  let hostRevCall = null
  for (const h of found.switchEnvRev) {
    const m = h.snippet.match(/([A-Za-z_$][\w$]*)\s*=\s*(\(\s*0\s*,\s*[A-Za-z_$][\w$.]*\s*\)\(\)|[A-Za-z_$][\w$.]*\(\))/)
    if (m) {
      envRevVar = m[1]
      hostRevCall = m[2]
      break
    }
  }

  return {
    found,
    loginShellHasComparator: Boolean(loginShellHasComparator),
    cacheRevVar,
    envRevVar,
    hostRevCall
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function isPidAlive(pid) {
  if (!pid || !Number.isFinite(pid)) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e?.code === 'EPERM'
  }
}

export async function attachMainLogpoints({ inspectPort, outMainDir, onEvent, stderrLog }) {
  const located = locateMainLogpoints(outMainDir)
  const start = Date.now()
  let targetUrl = null
  while (Date.now() - start < 30000) {
    try {
      const res = await fetch(`http://127.0.0.1:${inspectPort}/json`)
      if (res.ok) {
        const list = await res.json()
        const target = list.find((t) => t.webSocketDebuggerUrl)
        if (target) {
          targetUrl = target.webSocketDebuggerUrl
          break
        }
      }
    } catch {}
    await sleep(250)
  }
  if (!targetUrl) throw new Error(`Inspector on port ${inspectPort} did not become ready`)

  const ws = new WebSocket(targetUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })

  let nextId = 1
  const pending = new Map()
  const events = []
  const switchStartBpIds = new Set()
  let holdCfg = null
  let lastShellStartAt = 0
  let lastShellReplaceAt = 0

  const record = (ev) => {
    events.push(ev)
    if (ev.event === 'shellStart') lastShellStartAt = ev.t
    if (ev.event === 'shellReplace') lastShellReplaceAt = ev.t
    onEvent?.(ev)
  }

  function sendCmd(method, params = {}) {
    const id = nextId++
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }

  ws.addEventListener('message', async (msg) => {
    let data
    try {
      data = JSON.parse(String(msg.data))
    } catch {
      return
    }
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id)
      pending.delete(data.id)
      if (data.error) reject(new Error(`${data.error.message} (${data.error.code})`))
      else resolve(data.result)
      return
    }
    if (data.method === 'Runtime.consoleAPICalled') {
      const args = data.params?.args || []
      if (args[0]?.value === 'QA_LP' && typeof args[1]?.value === 'string') {
        try {
          record(JSON.parse(args[1].value))
        } catch {}
      }
      return
    }
    if (data.method === 'Debugger.paused') {
      const hitBps = data.params?.hitBreakpoints || []
      const isSwitchStart = hitBps.some((id) => switchStartBpIds.has(id))
      try {
        if (isSwitchStart) {
          let envRev = null
          const frameId = data.params?.callFrames?.[0]?.callFrameId
          if (frameId && located.envRevVar) {
            try {
              const evRes = await sendCmd('Debugger.evaluateOnCallFrame', {
                callFrameId: frameId,
                expression: located.envRevVar,
                returnByValue: true
              })
              if (typeof evRes?.result?.value === 'number') envRev = evRes.result.value
            } catch {}
          }
          const pausedAt = Date.now()
          record({ event: 'switchStart', t: pausedAt, rev: envRev, held: Boolean(holdCfg) })
          if (holdCfg) {
            const cfg = holdCfg
            holdCfg = null
            const deadline = Date.now() + (cfg.timeoutMs ?? 4500)
            let shellPid = null
            if (cfg.expectShell && cfg.doneFile) {
              while (Date.now() < deadline) {
                if (existsSync(cfg.doneFile)) {
                  const raw = readFileSync(cfg.doneFile, 'utf8').trim()
                  const parsed = Number(raw)
                  if (Number.isFinite(parsed) && parsed > 0) shellPid = parsed
                  break
                }
                await sleep(30)
              }
              if (shellPid) {
                while (Date.now() < deadline && isPidAlive(shellPid)) {
                  await sleep(30)
                }
              }
              await sleep(cfg.settleMs ?? 150)
            } else {
              await sleep(cfg.noShellWaitMs ?? 600)
            }
            record({
              event: 'switchResume',
              t: Date.now(),
              waitedMs: Date.now() - pausedAt,
              shellPidSeen: Boolean(shellPid)
            })
          }
        }
      } catch (err) {
        stderrLog?.(`paused handler error: ${err?.message || err}`)
      } finally {
        await sendCmd('Debugger.resume').catch(() => {})
      }
    }
  })

  await sendCmd('Runtime.enable')
  await sendCmd('Debugger.enable')

  const bpSummary = []
  async function addLogpoint(label, hits, expr) {
    for (const h of hits) {
      const condition = `(console.error('QA_LP', JSON.stringify(${expr})), false)`
      try {
        const res = await sendCmd('Debugger.setBreakpointByUrl', {
          lineNumber: h.lineNumber,
          columnNumber: h.columnNumber,
          urlRegex: h.urlRegex,
          condition
        })
        bpSummary.push({ label, chunk: h.relChunk, line: h.lineNumber, col: h.columnNumber, bpId: res.breakpointId })
      } catch (e) {
        bpSummary.push({ label, chunk: h.relChunk, error: String(e) })
      }
    }
  }

  const revExpr = located.cacheRevVar ? `typeof ${located.cacheRevVar}==='number'?${located.cacheRevVar}:null` : 'null'
  const revAfterExpr = located.cacheRevVar
    ? located.loginShellHasComparator
      ? `typeof ${located.cacheRevVar}==='number'?${located.cacheRevVar}:null`
      : `typeof ${located.cacheRevVar}==='number'?${located.cacheRevVar}+1:null`
    : 'null'
  const hostRevExpr = located.hostRevCall ? `(()=>{try{return ${located.hostRevCall}}catch{return null}})()` : 'null'

  await addLogpoint('shellStart', located.found.shellStart, `{event:'shellStart',t:Date.now(),rev:${revExpr}}`)
  await addLogpoint('shellBefore', located.found.shellBefore, `{event:'shellBefore',t:Date.now(),rev:${revExpr}}`)
  await addLogpoint('shellReplace', located.found.shellReplace, `{event:'shellReplace',t:Date.now(),revAfter:${revAfterExpr}}`)
  await addLogpoint('afterLaunchEnv', located.found.afterLaunchEnv, `{event:'afterLaunchEnv',t:Date.now(),rev:${hostRevExpr}}`)
  await addLogpoint('switchStopEarly', located.found.switchStopEarly, `{event:'switchStop',where:'afterLaunchEnv',t:Date.now(),rev:${hostRevExpr}}`)
  await addLogpoint('switchStopMid', located.found.switchStopMid, `{event:'switchStop',where:'mid',t:Date.now(),rev:${hostRevExpr}}`)
  await addLogpoint('preCommit', located.found.preCommit, `{event:'preCommit',t:Date.now()}`)

  // Real breakpoint on switchStart so we can hold deterministically when armed
  for (const h of located.found.switchStart) {
    try {
      const res = await sendCmd('Debugger.setBreakpointByUrl', {
        lineNumber: h.lineNumber,
        columnNumber: h.columnNumber,
        urlRegex: h.urlRegex
      })
      switchStartBpIds.add(res.breakpointId)
      bpSummary.push({ label: 'switchStart', chunk: h.relChunk, line: h.lineNumber, col: h.columnNumber, bpId: res.breakpointId })
    } catch (e) {
      bpSummary.push({ label: 'switchStart', chunk: h.relChunk, error: String(e) })
    }
  }

  return {
    located: {
      loginShellHasComparator: located.loginShellHasComparator,
      cacheRevVar: located.cacheRevVar,
      envRevVar: located.envRevVar,
      hostRevCall: located.hostRevCall,
      breakpoints: bpSummary
    },
    events,
    get lastShellStartAt() {
      return lastShellStartAt
    },
    get lastShellReplaceAt() {
      return lastShellReplaceAt
    },
    armSwitchHold(cfg) {
      holdCfg = cfg
    },
    disarmSwitchHold() {
      holdCfg = null
    },
    sliceFrom(idx) {
      return events.slice(idx)
    },
    async close() {
      holdCfg = null
      try {
        await sendCmd('Debugger.resume').catch(() => {})
        ws.close()
      } catch {}
    }
  }
}
