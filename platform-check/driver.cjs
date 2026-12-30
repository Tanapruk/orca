const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { execFileSync, spawnSync } = require('node:child_process')
const { _electron: electron } = require(path.join(process.cwd(), 'node_modules/playwright-core'))

const build = process.argv[2]
const isMac = process.platform === 'darwin'
const isWin = process.platform === 'win32'
if ((!isMac && !isWin) || process.env.GITHUB_ACTIONS !== 'true' || process.env.FIXTURE_RUNNER_ENVIRONMENT !== 'github-hosted') {
  throw Error('unsupported-runner')
}
if (isMac && process.arch !== 'arm64') throw Error('expected-arm64')
if (isWin && process.arch !== 'x64') throw Error('expected-x64')

const hosted = process.env.RUNNER_TEMP
const out = process.env.OUT_DIR
const runnerHome = fs.realpathSync(os.homedir())
const root = path.join(fs.realpathSync(hosted), 'account-fixture-' + build)
const isolatedHome = path.join(root, 'home')
const data = path.join(root, 'data')
const project = path.join(root, 'project')
const bin = path.join(root, 'bin')
const fake = path.join(bin, isWin ? 'agy.exe' : 'agy')
const wincred = isWin ? path.join(__dirname, 'wincred.exe') : null
const chain = path.join(root, 'fixture-' + build + '.keychain-db')
const fixturePassword = 'fixture'
const OTHER_AGENTS = ['claude', 'codex', 'gemini', 'grok', 'opencode', 'pi', 'cursor-agent']

let home = isMac ? runnerHome : isolatedHome
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const safeError = (code) => Object.assign(new Error(code), { receiptCode: code })
function assert(ok, code) { if (!ok) throw safeError(code) }

const log = (stage, detail) => {
  fs.appendFileSync(path.join(out, build + '.jsonl'), JSON.stringify({ stage, detail }) + '\n')
  console.log(build, stage)
}

function launchEnv(currentHome = home) {
  if (isMac) {
    return {
      HOME: currentHome,
      USERPROFILE: currentHome,
      PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
      SHELL: '/bin/bash',
      USER: process.env.USER ?? 'runner',
      LOGNAME: process.env.LOGNAME ?? 'runner',
      TMPDIR: path.join(root, 'tmp'),
      XDG_CONFIG_HOME: path.join(root, 'config'),
      XDG_CACHE_HOME: path.join(root, 'cache'),
      CLAUDE_CONFIG_DIR: path.join(root, 'claude'),
      CODEX_HOME: path.join(root, 'codex'),
      ...(process.env.SECURITYSESSIONID ? { SECURITYSESSIONID: process.env.SECURITYSESSIONID } : {}),
      ...(process.env.__CF_USER_TEXT_ENCODING ? { __CF_USER_TEXT_ENCODING: process.env.__CF_USER_TEXT_ENCODING } : {}),
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_DISABLE_MACOS_LOGIN_SHELL: '1',
      ORCA_E2E_HOME_DIR: currentHome,
      ORCA_E2E_USER_DATA_DIR: data,
      ORCA_E2E_HEADLESS: '1',
      ORCA_TELEMETRY_DISABLED: '1',
      FIXTURE_ROOT: root,
      AGY_UNIFIED_LOGIN: '0',
      NODE_ENV: 'development'
    }
  }
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue
    if (/^(ELECTRON_RUN_AS_NODE|ORCA_|AGY_|ANTHROPIC_|OPENAI_|GOOGLE_|GEMINI_|CODEX_|CLAUDE_|GH_TOKEN$|GITHUB_TOKEN$|PATH$|PSMODULEPATH$)/i.test(k)) continue
    env[k] = v
  }
  const appData = path.join(currentHome, 'Roaming')
  const localAppData = path.join(currentHome, 'Local')
  const tmpDir = path.join(root, 'tmp')
  const dirs = [
    appData,
    localAppData,
    tmpDir,
    path.join(root, 'config'),
    path.join(root, 'cache'),
    path.join(root, 'state'),
    path.join(root, 'claude'),
    path.join(root, 'codex')
  ]
  for (const d of dirs) fs.mkdirSync(d, { recursive: true })
  Object.assign(env, {
    HOME: currentHome,
    USERPROFILE: currentHome,
    HOMEDRIVE: currentHome.slice(0, 2),
    HOMEPATH: currentHome.slice(2),
    APPDATA: appData,
    LOCALAPPDATA: localAppData,
    TEMP: tmpDir,
    TMP: tmpDir,
    XDG_CONFIG_HOME: path.join(root, 'config'),
    XDG_CACHE_HOME: path.join(root, 'cache'),
    XDG_DATA_HOME: path.join(root, 'xdg-data'),
    XDG_STATE_HOME: path.join(root, 'state'),
    CLAUDE_CONFIG_DIR: path.join(root, 'claude'),
    CODEX_HOME: path.join(root, 'codex'),
    PATH: [
      bin,
      path.dirname(process.execPath),
      'C:\\Windows\\System32',
      'C:\\Windows',
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0',
      'C:\\Program Files\\Git\\cmd',
      'C:\\Program Files\\Git\\mingw64\\bin'
    ].join(';'),
    HTTPS_PROXY: 'http://127.0.0.1:9519',
    HTTP_PROXY: 'http://127.0.0.1:9519',
    NO_PROXY: 'localhost,127.0.0.1',
    NODE_USE_ENV_PROXY: '1',
    GIT_CONFIG_GLOBAL: 'NUL',
    GIT_CONFIG_NOSYSTEM: '1',
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_E2E_HOME_DIR: currentHome,
    ORCA_E2E_USER_DATA_DIR: data,
    ORCA_E2E_HEADLESS: '1',
    ORCA_TELEMETRY_DISABLED: '1',
    FIXTURE_ROOT: root,
    FIXTURE_WINCRED: wincred,
    AGY_UNIFIED_LOGIN: '0',
    NODE_ENV: 'development'
  })
  return env
}

function keychainCommand(currentHome, args, options = {}) {
  return spawnSync('/usr/bin/security', args, {
    env: launchEnv(currentHome),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 8000,
    ...options
  })
}
function securityAt(currentHome, ...args) {
  const result = keychainCommand(currentHome, args)
  assert(result.status === 0, 'security-' + args[0] + '-' + (result.status ?? result.error?.code ?? 'unavailable'))
}
function configureKeychain(currentHome) {
  securityAt(currentHome, 'unlock-keychain', '-p', fixturePassword, chain)
  securityAt(currentHome, 'default-keychain', '-s', chain)
  securityAt(currentHome, 'list-keychains', '-s', chain)
}

function wincredCmd(args, options = {}) {
  return spawnSync(wincred, args, {
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 8000,
    ...options
  })
}

const email = (who) => who + '@example.invalid'
function makeCredentialValue(who, unified) {
  const claims = { iss: 'https://accounts.google.com', sub: 'fixture-' + who, email: email(who), email_verified: true }
  return JSON.stringify({
    id_token_email: email(who),
    id_token: 'e30.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.fixture',
    unified,
    auth_method: 'consumer',
    token: {
      access_token: 'fixture-' + who,
      refresh_token: 'fixture-refresh-' + who,
      expiry: '2030-01-01T00:00:00Z'
    }
  })
}

function stageCredential(who, unified) {
  const value = makeCredentialValue(who, unified)
  if (isMac) {
    const encoded = 'go-keyring-base64:' + Buffer.from(value).toString('base64')
    const account = unified ? 'antigravity-unified' : 'antigravity'
    const input = 'add-generic-password -U ' + (who === 'A' ? '-A ' : '') + '-s "gemini" -a "' + account + '" -w ' + encoded + ' "' + chain + '"\n'
    const result = keychainCommand(runnerHome, ['-i'], { input, stdio: ['pipe', 'ignore', 'ignore'] })
    assert(result.status === 0, 'seed-keychain-' + who + '-' + (result.status ?? result.error?.code ?? 'unavailable'))
    return
  }
  const user = unified ? 'antigravity-unified' : 'antigravity'
  const targetName = 'gemini:' + user
  const result = wincredCmd(['write', targetName, user], { input: value })
  assert(result.status === 0, 'seed-wincred-' + who + '-' + (result.status ?? result.error?.code ?? 'unavailable'))
}

function current() {
  if (isMac) {
    const r = keychainCommand(home, ['find-generic-password', '-s', 'gemini', '-a', 'antigravity', '-w'])
    assert(r.status === 0, 'missing-item')
    return JSON.parse(Buffer.from(r.stdout.trim().replace(/^go-keyring-base64:/, ''), 'base64').toString('utf8'))
  }
  const r = wincredCmd(['read', 'gemini:antigravity'])
  assert(r.status === 0, 'missing-item')
  return JSON.parse(r.stdout)
}

function checkSlotsPresent() {
  if (isMac) {
    return ['antigravity', 'antigravity-unified'].filter(
      (a) => spawnSync('/usr/bin/security', ['find-generic-password', '-s', 'gemini', '-a', a], { stdio: 'ignore' }).status === 0
    )
  }
  return ['antigravity', 'antigravity-unified'].filter((a) => wincredCmd(['check', 'gemini:' + a]).status === 0)
}

let app
let page

async function start(checkEncryption = true) {
  const args = isMac
    ? [process.cwd(), '-ApplePersistenceIgnoreState', 'YES']
    : [
        '--user-data-dir=' + data,
        '--proxy-server=http://127.0.0.1:9519',
        '--disable-background-networking',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
        process.cwd()
      ]
  app = await electron.launch({
    args,
    env: launchEnv(),
    timeout: 60000
  })
  page = await app.firstWindow({ timeout: 45000 })
  page.setDefaultTimeout(9000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const checked = await app.evaluate(
    async ({ app, safeStorage }, expected) => {
      if (expected.isMac && process.getgid() !== expected.gid) throw Error('group')
      const fs = process.getBuiltinModule('node:fs')
      const cp = process.getBuiltinModule('node:child_process')
      const agent = fs.realpathSync(expected.fake)
      const actualHome = fs.realpathSync(app.getPath('home'))
      const actualData = fs.realpathSync(app.getPath('userData'))
      const norm = (p) => (expected.isWin ? p.toLowerCase() : p)
      let legacy = 'not found'
      let unified = 'not found'
      if (expected.isMac) {
        legacy = cp.spawnSync('/usr/bin/security', ['find-generic-password', '-s', 'gemini', '-a', 'antigravity'], { stdio: 'ignore', timeout: 3000 }).status === 0 ? 'found' : 'not found'
        unified = cp.spawnSync('/usr/bin/security', ['find-generic-password', '-s', 'gemini', '-a', 'antigravity-unified'], { stdio: 'ignore', timeout: 3000 }).status === 0 ? 'found' : 'not found'
      } else {
        legacy = cp.spawnSync(expected.wincred, ['check', 'gemini:antigravity'], { stdio: 'ignore', timeout: 3000 }).status === 0 ? 'found' : 'not found'
        unified = cp.spawnSync(expected.wincred, ['check', 'gemini:antigravity-unified'], { stdio: 'ignore', timeout: 3000 }).status === 0 ? 'found' : 'not found'
      }
      return {
        home: norm(actualHome) === norm(expected.home),
        data: norm(actualData) === norm(expected.data),
        agent: norm(agent) === norm(expected.fake),
        encryption: expected.checkEncryption ? safeStorage.isEncryptionAvailable() : null,
        legacy,
        unified
      }
    },
    { home, data, fake, checkEncryption, isMac, isWin, wincred, gid: Number(process.env.EXPECTED_GID || 0) }
  )
  assert(checked.home && checked.data && checked.agent, 'electron-isolation')
  await page.waitForFunction(() => Boolean(window.api?.rateLimits?.refreshAntigravity && window.api?.runtime?.call), null, { timeout: 20000 })
  const later = page.getByText('Set up later', { exact: true }).first()
  if (await later.isVisible().catch(() => false)) await later.click().catch(() => {})
  return checked
}

async function stop() {
  if (!app) return { graceful: true, alreadyStopped: true }
  const running = app
  let child
  try { child = running.process() } catch {}
  app = null
  page = null
  let closed = false
  await Promise.race([
    running.close().then(() => { closed = true }).catch(() => {}),
    wait(20000)
  ])
  const graceful = closed && (child?.exitCode !== null || child?.signalCode !== null || true)
  let forced = false
  if (child && child.exitCode === null && child.signalCode === null) {
    forced = true
    try { child.kill('SIGTERM') } catch {}
    await wait(1500)
    if (child.exitCode === null && child.signalCode === null) {
      try { child.kill('SIGKILL') } catch {}
    }
  }
  return { graceful: closed && !forced, forced, exitCode: child?.exitCode ?? null }
}

async function rpc(method, params, timeoutMs = 25000) {
  log('call', method)
  const answer = await Promise.race([
    page.evaluate((request) => window.api.runtime.call(request), { method, params }),
    wait(timeoutMs).then(() => { throw safeError(method + '-timeout') })
  ])
  if (!answer || !answer.ok) {
    const message = String(answer?.error?.message ?? '')
    const detail = /keychain|credential/i.test(message) ? ':credential-access'
      : /sign in with agy/i.test(message) ? ':fixture-login-not-read'
        : /snapshot|vault|safe storage/i.test(message) ? ':saved-vault'
          : /not enabled|disabled/i.test(message) ? ':disabled' : ''
    throw safeError(method + ':' + String(answer?.error?.code ?? 'rejected').replace(/[^a-z_]/gi, '') + detail)
  }
  return answer.result
}

function buildStandins() {
  if (isMac) {
    fs.writeFileSync(
      path.join(root, 'launcher.c'),
      `#include <unistd.h>
#include <stdlib.h>
int main(int argc, char **argv) {
  char **args = calloc((size_t)argc + 2, sizeof(char*));
  if (!args) return 126;
  args[0] = ${JSON.stringify(process.execPath)};
  args[1] = ${JSON.stringify(path.join(__dirname, 'chat.mjs'))};
  for (int i = 1; i < argc; i++) args[i + 1] = argv[i];
  execv(args[0], args);
  return 127;
}
`
    )
    execFileSync('/usr/bin/clang', [path.join(root, 'launcher.c'), '-o', fake], { stdio: 'ignore', timeout: 30000 })
    assert(fs.realpathSync(fake) === fake, 'fake-path')

    const stubBin = path.join(root, 'stub')
    fs.writeFileSync(
      path.join(root, 'stub.c'),
      `#include <stdio.h>
#include <string.h>
int main(int argc, char **argv) {
  for (int i = 1; i < argc; i++) {
    if (strcmp(argv[i], "--version") == 0 || strcmp(argv[i], "-v") == 0) {
      puts("0.0.0-standin");
      return 0;
    }
  }
  return 0;
}
`
    )
    execFileSync('/usr/bin/clang', [path.join(root, 'stub.c'), '-o', stubBin], { stdio: 'ignore', timeout: 30000 })
    for (const name of OTHER_AGENTS) {
      const dest = path.join(bin, name)
      fs.copyFileSync(stubBin, dest)
      fs.chmodSync(dest, 0o755)
    }
    return
  }

  const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'
  const csPath = path.join(root, 'agy.cs')
  const nodeExe = process.execPath
  const chatScript = path.join(__dirname, 'chat.mjs')
  fs.writeFileSync(
    csPath,
    `using System;
using System.Diagnostics;
using System.Linq;
using System.Text;
class AgyLauncher {
  static string Quote(string a) {
    if (a.Length > 0 && a.IndexOfAny(new char[] { ' ', '\\t', '"' }) < 0) return a;
    var sb = new StringBuilder("\\"");
    int bs = 0;
    foreach (char c in a) {
      if (c == '\\\\') { bs++; }
      else if (c == '"') { sb.Append('\\\\', bs * 2 + 1).Append('"'); bs = 0; }
      else { sb.Append('\\\\', bs).Append(c); bs = 0; }
    }
    sb.Append('\\\\', bs * 2).Append('"');
    return sb.ToString();
  }
  static int Main(string[] args) {
    string node = ${JSON.stringify(nodeExe)};
    string script = ${JSON.stringify(chatScript)};
    string all = Quote(script) + (args.Length > 0 ? " " + string.Join(" ", args.Select(Quote)) : "");
    var psi = new ProcessStartInfo(node, all);
    psi.UseShellExecute = false;
    using (var p = Process.Start(psi)) {
      p.WaitForExit();
      return p.ExitCode;
    }
  }
}
`
  )
  execFileSync(csc, ['-nologo', '-optimize+', '-out:' + fake, csPath], { stdio: 'ignore', timeout: 30000 })
  assert(fs.realpathSync(fake).toLowerCase() === fake.toLowerCase(), 'fake-path')

  const stubExe = path.join(__dirname, 'stub.exe')
  for (const name of OTHER_AGENTS) {
    fs.copyFileSync(stubExe, path.join(bin, name + '.exe'))
  }
}

async function setup() {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  for (const dir of [bin, data, project, path.join(root, 'tmp'), path.join(home, '.gemini')]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  }
  if (isMac) {
    securityAt(runnerHome, 'create-keychain', '-p', fixturePassword, chain)
    configureKeychain(runnerHome)
    for (const name of ['Orca Dev', 'Orca', 'Electron', 'Chromium']) {
      securityAt(runnerHome, 'add-generic-password', '-U', '-A', '-s', name + ' Safe Storage', '-a', name, '-w', 'fixture-safe-storage', chain)
    }
  }
  stageCredential('A', false)
  assert(current().id_token_email === email('A'), 'staged-credential-readback')
  buildStandins()

  const end = Date.now() + 86400000
  fs.writeFileSync(
    path.join(root, 'scenario'),
    JSON.stringify({
      contextNeedle: 'CTX-CASE2',
      accounts: {
        A: { quotaTrigger: 'TRIGGER_LIMIT_A', quotaResetAtMs: end, gemini5hRemaining: 0.9, geminiWeeklyRemaining: 0.9 },
        B: { gemini5hRemaining: 0.9, geminiWeeklyRemaining: 0.9 },
        C: { gemini5hRemaining: 0, geminiWeeklyRemaining: 0, alwaysQuotaLimit: true }
      }
    })
  )

  fs.writeFileSync(
    path.join(data, 'orca-data.json'),
    JSON.stringify({
      settings: {
        automaticAccountSwitching: true,
        automaticAccountSwitchFloors: { antigravity: Date.now() - 60000 },
        nativeChatProviders: { antigravity: true },
        agentStatusHooksEnabled: true,
        nativeChatAutoContinueAfterUsageLimit: true,
        nativeChatAutoContinueAfterUsageLimitDefaultedOn: true,
        agentCliUpdateMode: 'off',
        checkAgentCliUpdates: false,
        agentCmdOverrides: { antigravity: fake },
        telemetry: { optedIn: false, installId: '00000000-0000-4000-8000-000000000000', existedBeforeTelemetryRelease: false }
      },
      onboarding: { flowVersion: 4, closedAt: 1, outcome: 'completed', lastCompletedStep: 5 },
      ui: { usagePercentageDisplayChangeNoticeDismissed: true, sidebarSectionsIntro: 'dismissed', unifiedSidebarIntro: 'dismissed' }
    }),
    { mode: 0o600 }
  )

  const gitBin = isMac ? '/usr/bin/git' : 'git'
  execFileSync(gitBin, ['init', '-q', project], { stdio: 'ignore', timeout: 8000 })
  execFileSync(gitBin, ['-C', project, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-qm', 'Initialize fixture'], {
    stdio: 'ignore',
    timeout: 8000
  })
}

const target = { runtime: 'host' }
const ids = {}
const tag = (id) => Object.keys(ids).find((k) => ids[k] === id) ?? null
const select = (k) => rpc('accounts.antigravitySelect', { target, accountId: ids[k], runningSessions: 'keep' })

async function add(k) {
  if (k !== 'A') stageCredential(k, false)
  const s = await rpc('accounts.antigravityAddCurrent', target)
  ids[k] = s.accounts.find((a) => a.email === email(k))?.id
  assert(ids[k], 'missing-' + k)
}

async function state() {
  const s = await rpc('accounts.antigravityList', target)
  const l = current()
  const signedOutAccounts = (s.accounts || []).filter((a) => a.signedOut || a.signedOutAt).map((a) => tag(a.id))
  return {
    selected: tag(s.selectedAccountId),
    active: tag(s.activeAccountId),
    accounts: (s.accounts || []).map((a) => [tag(a.id), a.displayName, Boolean(a.signedOut || a.signedOutAt)]),
    signedOut: signedOutAccounts,
    chatAgySignedOut: Boolean(s.chatAgySignedOut),
    slot: l.id_token_email.split('@')[0]
  }
}

const events = () =>
  fs.existsSync(path.join(root, 'events'))
    ? fs.readFileSync(path.join(root, 'events'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
    : []
const prompts = () => events().filter((x) => x.event === 'session/prompt').map((x) => [x.account, x.sessionId, x.hitLimit, x.hasPriorContext])

async function until(check, ms = 25000) {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await wait(100)
  assert(check(), 'wait-expired')
}

let worktree

async function launchAndVerifyChat(expectedAccount, promptText, { expectLimit = false } = {}) {
  const n = prompts().length
  const started = await rpc('agent.launch', {
    agent: 'antigravity',
    surface: 'chat',
    target: { kind: 'existing', worktree },
    prompt: { text: promptText, delivery: 'submit' },
    presentation: 'focused'
  })
  await until(() => prompts().length > n, 30000)
  if (expectLimit) {
    await until(() => prompts().length >= n + 2, 60000)
    await wait(5000)
  } else {
    await wait(2000)
  }
  const casePrompts = prompts().slice(n)
  const sessionId = casePrompts[0][1]
  const wantedAccount = expectLimit ? 'B' : expectedAccount
  const wantedText = 'Standin reply from account ' + wantedAccount
  const id = started.outcome?.sessionId
  const receipt = await rpc('agent.read', { id }).catch(() => null)
  const replies = events().filter((e) => e.event === 'sent' && e.sessionId === sessionId)
  const st = await state()
  return {
    prompts: casePrompts,
    sent: replies.map((e) => e.account),
    recorded: JSON.stringify(receipt ?? null).includes(wantedText),
    state: st
  }
}

let originalKeychains = []
let previousKeychain = ''
if (isMac) {
  const sec = (...args) => execFileSync('/usr/bin/security', args, { timeout: 6500, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  originalKeychains = sec('list-keychains', '-d', 'user').split('\n').map((s) => s.trim().replaceAll('"', '')).filter(Boolean)
  previousKeychain = sec('default-keychain', '-d', 'user').replaceAll('"', '')
}

function snapshot() {
  const configs = {}
  for (const f of ['.codex/config.toml', '.claude/settings.json', '.gemini/settings.json', '.gemini/antigravity-cli/settings.json']) {
    const file = path.join(runnerHome, f)
    configs[f] = fs.existsSync(file) ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null
  }
  return { configs, slots: checkSlotsPresent() }
}

async function runCase5Timing() {
  await select('B')
  await select('A')
  const samples = []
  for (let i = 0; i < 20; i++) {
    const k = i % 2 === 0 ? 'B' : 'A'
    const t0 = performance.now()
    const res = await select(k)
    const dt = Math.round((performance.now() - t0) * 10) / 10
    assert(res.selectedAccountId === ids[k] && res.activeAccountId === ids[k], 'timing-mismatch-' + i)
    assert(!res.chatAgySignedOut && !(res.accounts || []).some((a) => a.signedOut || a.signedOutAt), 'timing-signout-' + i)
    samples.push(dt)
  }
  const sorted = [...samples].sort((a, b) => a - b)
  const medianMs = Math.round(((sorted[9] + sorted[10]) / 2) * 10) / 10
  const meanMs = Math.round((samples.reduce((a, b) => a + b, 0) / samples.length) * 10) / 10
  const finalState = await state()
  assert(finalState.selected === 'A' && finalState.active === 'A' && finalState.slot === 'A' && finalState.signedOut.length === 0, 'timing-final-state')
  return {
    passed: true,
    count: samples.length,
    medianMs,
    minMs: sorted[0],
    maxMs: sorted[sorted.length - 1],
    meanMs,
    samples,
    finalState
  }
}

async function runCase1ManualRestart() {
  const chats = []
  let chatsOk = true
  for (const [label, k] of [['A1', 'A'], ['B', 'B'], ['A2', 'A']]) {
    await select(k)
    const res = await launchAndVerifyChat(k, 'Case1 turn ' + label)
    const ok =
      res.prompts.length === 1 &&
      res.prompts[0][0] === k &&
      !res.prompts[0][2] &&
      res.sent.length === 1 &&
      res.sent[0] === k &&
      res.recorded &&
      res.state.selected === k &&
      res.state.active === k &&
      res.state.slot === k &&
      res.state.signedOut.length === 0 &&
      !res.state.chatAgySignedOut
    chats.push({ label, k, ok, ...res })
    if (!ok) chatsOk = false
  }
  const stopInfo = await stop()
  await wait(1200)
  const relaunchIso = await start()
  await wait(2000)
  const afterRestart = await state()
  const restartOk =
    stopInfo.graceful &&
    afterRestart.selected === 'A' &&
    afterRestart.active === 'A' &&
    afterRestart.slot === 'A' &&
    afterRestart.accounts.length === 3 &&
    afterRestart.signedOut.length === 0 &&
    !afterRestart.chatAgySignedOut
  return { passed: chatsOk && restartOk, chatsOk, restartOk, chats, stopInfo, relaunchIso, afterRestart }
}

async function runCase2Limit() {
  await select('A')
  const res = await launchAndVerifyChat('A', 'CTX-CASE2 TRIGGER_LIMIT_A', { expectLimit: true })
  const sameSession = res.prompts.length === 2 && res.prompts[0][1] === res.prompts[1][1]
  const ok =
    sameSession &&
    res.prompts[0][0] === 'A' &&
    res.prompts[0][2] === true &&
    res.prompts[1][0] === 'B' &&
    res.prompts[1][2] === false &&
    res.sent.length === 1 &&
    res.sent[0] === 'B' &&
    res.recorded &&
    res.state.selected === 'B' &&
    res.state.active === 'B' &&
    res.state.slot === 'B' &&
    res.state.signedOut.length === 0 &&
    !res.state.chatAgySignedOut
  return { passed: ok, sameSession, ...res }
}

async function runCase3NewChatAfterB() {
  await select('A')
  const pre = await state()
  await select('B')
  const res = await launchAndVerifyChat('B', 'Case3 new chat on B')
  const ok =
    pre.selected === 'A' &&
    pre.active === 'A' &&
    res.prompts.length === 1 &&
    res.prompts[0][0] === 'B' &&
    res.prompts[0][2] === false &&
    res.sent.length === 1 &&
    res.sent[0] === 'B' &&
    res.recorded &&
    res.state.selected === 'B' &&
    res.state.active === 'B' &&
    res.state.slot === 'B' &&
    res.state.signedOut.length === 0 &&
    !res.state.chatAgySignedOut
  return { passed: ok, pre, ...res }
}

async function runCase4MenuRace() {
  await page.keyboard.press('Escape').catch(() => {})
  await page.evaluate(() => window.api.rateLimits?.refreshAntigravity?.().catch(() => {}))
  const trigger = page.locator('button[data-usage-trigger]:visible, button[aria-label="Usage"]:visible').first()
  try {
    await trigger.waitFor({ state: 'visible', timeout: 8000 })
  } catch {
    await page.evaluate(() => window.api.rateLimits?.refreshAntigravity?.().catch(() => {}))
    await trigger.waitFor({ state: 'visible', timeout: 12000 })
  }
  await select('B')
  const trials = []
  const targets = ['A', 'B', 'A', 'B', 'A']
  for (let i = 0; i < targets.length; i++) {
    const k = targets[i]
    for (let e = 0; e < 3; e++) {
      const exp = await trigger.getAttribute('aria-expanded').catch(() => null)
      if (exp !== 'true') break
      await page.keyboard.press('Escape').catch(() => {})
      await wait(150)
    }
    const trialStart = Date.now()
    const [swRes, menuRes] = await Promise.allSettled([
      (async () => {
        const startOffsetMs = Date.now() - trialStart
        const t0 = performance.now()
        const r = await select(k)
        return {
          startOffsetMs,
          ms: Math.round((performance.now() - t0) * 10) / 10,
          selected: tag(r.selectedAccountId),
          active: tag(r.activeAccountId)
        }
      })(),
      (async () => {
        const clickOffsetMs = Date.now() - trialStart
        await trigger.click({ force: true, timeout: 6000 })
        await page.waitForFunction(
          () => Boolean(document.querySelector('button[data-usage-trigger][aria-expanded="true"], button[aria-label="Usage"][aria-expanded="true"]')),
          null,
          { timeout: 6000 }
        )
        const expandedOffsetMs = Date.now() - trialStart
        const sub = page.locator('[data-slot="dropdown-menu-sub-trigger"]:has-text("Antigravity")').first()
        let subHovered = false
        if (await sub.isVisible().catch(() => false)) {
          await sub.hover({ force: true }).catch(() => {})
          subHovered = true
        }
        return { clickOffsetMs, expandedOffsetMs, expanded: true, subHovered }
      })()
    ])
    await wait(350)
    const st = await state()
    const ok =
      swRes.status === 'fulfilled' &&
      menuRes.status === 'fulfilled' &&
      st.selected === k &&
      st.active === k &&
      st.slot === k &&
      st.signedOut.length === 0 &&
      !st.chatAgySignedOut
    trials.push({
      trial: i + 1,
      target: k,
      ok,
      switchStatus: swRes.status,
      switchDetail: swRes.status === 'fulfilled' ? swRes.value : swRes.reason?.receiptCode ?? swRes.reason?.message,
      menuStatus: menuRes.status,
      menuDetail: menuRes.status === 'fulfilled' ? menuRes.value : menuRes.reason?.message?.slice(0, 120),
      state: st
    })
    await page.keyboard.press('Escape').catch(() => {})
    await wait(150)
    await page.keyboard.press('Escape').catch(() => {})
    await wait(150)
  }
  const passedCount = trials.filter((t) => t.ok).length
  return { passed: passedCount === 5, passedCount, total: 5, trials }
}

async function runCase(name, fn, summary) {
  try {
    const detail = await fn()
    const passed = detail?.passed !== false
    summary.cases[name] = { passed, detail }
    if (!passed) summary.failedCases.push(name)
    log(name, detail)
  } catch (e) {
    const err = { passed: false, error: e.receiptCode ?? e.name, message: String(e.message || '').split('\n')[0].slice(0, 140) }
    summary.cases[name] = err
    summary.failedCases.push(name)
    log(name, err)
  }
}

async function run() {
  log('begin', { platform: process.platform, arch: process.arch, build })
  const before = snapshot()
  const config = path.join(runnerHome, '.gemini', 'antigravity-cli', 'settings.json')
  if (isMac) assert(!fs.existsSync(config), 'existing-config')
  log('before', before)
  assert(!before.slots.length, 'unexpected-items')

  const summary = { platform: process.platform, arch: process.arch, build, cases: {}, failedCases: [] }
  let headFailed = []
  if (build === 'base') {
    const headSummaryPath = path.join(out, 'head-summary.json')
    if (fs.existsSync(headSummaryPath)) {
      try { headFailed = JSON.parse(fs.readFileSync(headSummaryPath, 'utf8')).failedCases || [] } catch {}
    }
  }

  try {
    await setup()
    log('standins', { agy: path.basename(fake), others: OTHER_AGENTS })
    log('isolation', await start())
    await wait(1800)
    for (const k of ['A', 'B', 'C']) {
      await add(k)
      log('added', k)
    }
    await rpc('accounts.antigravityReorder', { target, accountIds: ['A', 'B', 'C'].map((k) => ids[k]) })
    await select('A')
    log('seed', await state())

    // Case 5 runs first on fresh seeded state on both head and base for apples-to-apples timing.
    await runCase('case5-timing', runCase5Timing, summary)

    const needFunctional = build === 'head' || headFailed.some((c) => c !== 'case5-timing')
    if (needFunctional) {
      await rpc('repo.add', { path: project, kind: 'git', displayName: 'Sample' })
      const list = await rpc('worktree.list', {})
      const norm = (p) => (isWin ? String(p || '').replaceAll('\\', '/').toLowerCase() : String(p || ''))
      worktree = list.worktrees.find(
        (x) => norm(x.path) === norm(project) || norm(x.git?.path) === norm(project) || x.displayName === 'Sample'
      )?.id
      assert(worktree, 'missing-worktree')

      if (isMac && build === 'head') {
        try {
          await rpc('terminal.create', { worktree })
          await wait(1400)
          const file = 'native/orca-terminal-host/.build/darwin-arm64/orca-terminal-host'
          log('host', {
            sha: createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
            live: execFileSync('/usr/sbin/lsof', ['-nP', '-Fpcn', file], { encoding: 'utf8' })
          })
        } catch (e) {
          log('host', { error: e.receiptCode ?? e.name })
        }
      }

      if (build === 'head' || headFailed.includes('case1-manual-restart')) {
        await runCase('case1-manual-restart', runCase1ManualRestart, summary)
      }
      if (build === 'head' || headFailed.includes('case2-limit')) {
        await runCase('case2-limit', runCase2Limit, summary)
      }
      if (build === 'head' || headFailed.includes('case3-new-chat-after-b')) {
        await runCase('case3-new-chat-after-b', runCase3NewChatAfterB, summary)
      }
      if (build === 'head' || headFailed.includes('case4-menu-race')) {
        await runCase('case4-menu-race', runCase4MenuRace, summary)
      }
    }

    log('end', await state())
  } finally {
    const finalStop = await stop()
    log('final-stop', finalStop)
    log('prompts', prompts())
    if (isMac && fs.existsSync(chain)) {
      securityAt(runnerHome, 'list-keychains', '-d', 'user', '-s', ...originalKeychains)
      securityAt(runnerHome, 'default-keychain', '-d', 'user', '-s', previousKeychain)
      securityAt(runnerHome, 'delete-keychain', chain)
    }
    if (isWin) {
      wincredCmd(['delete', 'gemini:antigravity'])
      wincredCmd(['delete', 'gemini:antigravity-unified'])
    }
    if (isMac) {
      for (const rel of ['.gemini/antigravity-cli/settings.json', '.gemini/settings.json']) {
        const fp = path.join(runnerHome, rel)
        if (before.configs[rel] === null && fs.existsSync(fp)) {
          const scratch = path.join(root, rel.replaceAll('/', '_'))
          fs.renameSync(fp, scratch)
          log('fixture-config', { rel, sha: createHash('sha256').update(fs.readFileSync(scratch)).digest('hex') })
        }
      }
    }
    const after = snapshot()
    const restored = isMac
      ? execFileSync('/usr/bin/security', ['default-keychain', '-d', 'user'], { encoding: 'utf8' }).trim().replaceAll('"', '') === previousKeychain
      : after.slots.length === 0
    log('after', { ...after, unchanged: JSON.stringify(before) === JSON.stringify(after), restored })
    fs.writeFileSync(path.join(out, build + '-summary.json'), JSON.stringify(summary, null, 2) + '\n')
  }

  if (summary.failedCases.length > 0) {
    process.exitCode = 1
  }
}

setTimeout(() => {
  log('timeout', true)
  try {
    if (app?.process()?.exitCode === null) app.process().kill('SIGKILL')
  } catch {}
  process.exit(2)
}, build === 'head' ? 420000 : 240000).unref()

run()
  .catch((e) => {
    log('blocked', { code: e.receiptCode ?? e.name, line: e.stack?.split('\n')[1]?.match(/:[0-9]+:[0-9]+/)?.[0] })
    process.exitCode = 1
  })
  .finally(() => process.exit(process.exitCode ?? 0))
