// The embedded Claude panel: the unmodified `claude` CLI in a PTY, streamed to the xterm panel over WS /pty.
// - Started lazily, when the panel first connects (never at server start), in app/workspace.
// - Studio MCP tools come from --mcp-config/--strict-mcp-config (no .mcp.json approval step), hooks + permissions from --settings.
// - Hooks report the session state (idle / busy / dialog) to POST /hook/:event, authenticated by a per-run token passed to the child
//   via env. "Ask" text from the panel is queued and typed in only when Claude is idle and the PTY has been quiet (never into a dialog).
// - Every prompt gets the canvas context (diagram, step, selection) appended by the UserPromptSubmit hook.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { WebSocket } from 'ws'
import * as pty from 'node-pty'

export type ClaudeState = 'off' | 'starting' | 'idle' | 'busy' | 'dialog' | 'exited'
export type CanvasContext = {
  diagram?: string; title?: string; step?: number; maxStep?: number; stepTitle?: string
  selected?: { id: string; label?: string; kind?: string }[]
}
type Opts = { port: number; workspace: string; bin?: string; mcpUrl: string; sessionLine?: () => string }

const QUIET_MS = 1500 // the PTY must be quiet this long before typing in (the spinner animates while Claude works)
const HOOKS = ['SessionStart', 'UserPromptSubmit', 'PermissionRequest', 'Notification', 'PostToolUse', 'Stop', 'SessionEnd'] as const
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function contextLine(c: CanvasContext): string {
  if (!c.diagram) return '[canvas: no diagram open]'
  const sel = c.selected?.length
    ? c.selected.slice(0, 8).map((s) => `${s.id}${s.label ? ` "${s.label}"` : ''}${s.kind ? ` (${s.kind})` : ''}`).join(', ')
    : 'nothing'
  return `[canvas: diagram "${c.title ?? c.diagram}" (id ${c.diagram}) · step ${c.step}/${c.maxStep}${c.stepTitle ? ` "${c.stepTitle}"` : ''} · selected: ${sel}]`
}

export function createClaude(o: Opts) {
  // A fresh token per spawned process: hooks from a killed process (its SessionEnd can land after the new one's SessionStart) get 403.
  let token = randomBytes(24).toString('hex')
  const bin = o.bin || [path.join(os.homedir(), '.local/bin/claude')].find((p) => fs.existsSync(p)) || 'claude'
  const hookSh = path.join(o.workspace, '.claude/hook.sh')
  let term: pty.IPty | null = null
  let state: ClaudeState = 'off'
  let lastOutputAt = 0
  let scrollback = ''
  let panel: WebSocket | null = null
  let context: CanvasContext = {}
  let size = { cols: 100, rows: 30 }
  const queue: string[] = []

  const send = (m: unknown) => { if (panel?.readyState === 1) panel.send(JSON.stringify(m)) }
  const status = (why: string) => send({ type: 'state', state, queue: queue.length, why })
  function setState(next: ClaudeState, why: string) {
    if (state === next) return
    state = next
    console.log(`[claude] ${next} (${why})`)
    status(why)
    drainSoon()
  }

  function childEnv() {
    const env: Record<string, string> = { TERM: 'xterm-256color', COLORTERM: 'truecolor', STUDIO_PORT: String(o.port), STUDIO_HOOK_TOKEN: token }
    for (const [k, v] of Object.entries(process.env)) {
      // Never fall back to API-key billing, and don't look like a nested Claude Code session (this server may be started from one).
      if (v === undefined || k === 'ANTHROPIC_API_KEY' || k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_')) continue
      if (!(k in env)) env[k] = v
    }
    return env
  }
  function args() {
    const hook = (ev: string) => [{ hooks: [{ type: 'command', command: `'${hookSh.replace(/'/g, `'\\''`)}' ${ev}` }] }]
    const settings = {
      permissions: { allow: ['mcp__studio__*'] },
      hooks: { ...Object.fromEntries(HOOKS.map((ev) => [ev, hook(ev)])), PreToolUse: [{ matcher: 'AskUserQuestion', hooks: hook('PreToolUse')[0].hooks }] },
    }
    const mcp = { mcpServers: { studio: { type: 'http', url: o.mcpUrl } } }
    // --setting-sources project,local: skip ~/.claude/settings.json so the learner's own plugins and hooks (which inject their own
    // context into every prompt) don't leak into the tutor. Our hooks come from --settings and still load; OAuth login is unaffected.
    return ['--setting-sources', 'project,local', '--mcp-config', JSON.stringify(mcp), '--strict-mcp-config', '--settings', JSON.stringify(settings)]
  }

  function start() {
    if (term) return
    scrollback = ''
    queue.length = 0
    token = randomBytes(24).toString('hex')
    state = 'starting'
    status('starting')
    try {
      term = pty.spawn(bin, args(), { name: 'xterm-256color', cols: size.cols, rows: size.rows, cwd: o.workspace, env: childEnv() })
    } catch (e) {
      term = null
      state = 'exited'
      const msg = `\r\n\x1b[31mCould not start Claude (${bin}): ${(e as Error).message}\x1b[0m\r\nSet CLAUDE_BIN to the claude executable and restart the studio.\r\n`
      scrollback += msg; send({ type: 'out', data: msg }); status('spawn failed')
      return
    }
    console.log(`[claude] started ${bin} in ${o.workspace}`)
    const t = term
    t.onData((d) => {
      lastOutputAt = Date.now()
      scrollback = (scrollback + d).slice(-200_000)
      send({ type: 'out', data: d })
    })
    t.onExit((e) => {
      if (term !== t) return
      term = null
      const msg = `\r\n\x1b[2m[claude exited (code ${e.exitCode})]\x1b[0m\r\n`
      scrollback += msg; send({ type: 'out', data: msg })
      setState('exited', `exit ${e.exitCode}`)
    })
  }

  let draining = false
  const drainSoon = () => { setTimeout(() => void drain(), 50) }
  async function drain() {
    if (draining) return
    draining = true
    try {
      while (queue.length && state === 'idle' && term) {
        const quietFor = Date.now() - lastOutputAt
        if (quietFor < QUIET_MS) { await sleep(QUIET_MS - quietFor); continue }
        const text = queue.shift()!
        console.log('[claude] typing in an ask')
        term.write(`\x1b[200~${text}\x1b[201~`) // bracketed paste: multi-line text stays one prompt
        await sleep(150)
        term.write('\r')
        setState('busy', 'ask sent') // optimistic; UserPromptSubmit confirms
      }
    } finally { draining = false }
  }

  function onPanelMessage(m: Record<string, unknown>) {
    switch (m.type) {
      case 'in': if (typeof m.data === 'string') term?.write(m.data); break // the user's keystrokes go straight through
      case 'resize': {
        const cols = Number(m.cols), rows = Number(m.rows)
        if (cols >= 20 && rows >= 5 && cols <= 500 && rows <= 200) { size = { cols, rows }; term?.resize(cols, rows) }
        break
      }
      case 'ask': {
        const text = String(m.text ?? '').trim().slice(0, 8000)
        if (!text) return
        queue.push(text)
        status('queued')
        drainSoon()
        break
      }
      case 'force_idle': if (term) setState('idle', 'manual'); break // after Esc-interrupt, where Stop does not fire
      case 'restart': { // also on a running session: a clean conversation (the eval harness uses this between cases)
        const t = term; term = null; state = 'off'; t?.kill(); start(); break
      }
    }
  }

  return {
    state: () => state,
    setContext(c: CanvasContext) { context = c },

    /** WS /pty connected (origin already checked). Newest panel wins; Claude starts on the first connect. */
    attach(ws: WebSocket) {
      if (panel?.readyState === 1) panel.close(4000, 'replaced by a newer tab')
      panel = ws
      send({ type: 'out', data: scrollback })
      status('connect')
      ws.on('message', (raw) => { let m; try { m = JSON.parse(String(raw)) } catch { return } onPanelMessage(m) })
      ws.on('close', () => { if (panel === ws) panel = null })
      if (!term && state === 'off') start()
    },

    /** POST /hook/:event from hook.sh. Returns [status, body]. */
    hook(ev: string, given: string | undefined, body: Record<string, unknown>): [number, unknown] {
      const a = Buffer.from(given ?? ''), b = Buffer.from(token)
      if (a.length !== b.length || !timingSafeEqual(a, b)) return [403, { error: 'bad token' }]
      send({ type: 'hook', ev, transcript: typeof body.transcript_path === 'string' ? body.transcript_path : undefined })
      switch (ev) {
        case 'SessionStart': setState('idle', ev); break
        case 'UserPromptSubmit':
          setState('busy', ev)
          return [200, { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: [o.sessionLine?.(), contextLine(context)].filter(Boolean).join('\n') } }]
        case 'PermissionRequest': setState('dialog', ev); break
        case 'Notification': {
          const nt = String(body.notification_type ?? ''), msg = String(body.message ?? '')
          if (/permission|elicitation/.test(nt) || /permission/i.test(msg)) setState('dialog', `Notification:${nt}`)
          else if (nt === 'idle_prompt') setState('idle', 'Notification:idle_prompt')
          break
        }
        case 'PreToolUse': if (body.tool_name === 'AskUserQuestion') setState('dialog', 'AskUserQuestion'); break
        case 'PostToolUse': if (state === 'dialog') setState('busy', ev); break
        case 'Stop': setState('idle', ev); break
        case 'SessionEnd': setState(term ? 'starting' : 'exited', ev); break // /clear ends a session and starts a new one
      }
      return [200, {}]
    },

    stop() { term?.kill(); term = null },
  }
}
