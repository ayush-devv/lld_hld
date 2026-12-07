#!/usr/bin/env node
// Stand-in for the `claude` CLI in verify.mjs (CLAUDE_BIN). It goes through the same plumbing the real one does:
// it reads --mcp-config and lists the studio tools over it, runs the hook commands from --settings (hook.sh + the token
// in its env), echoes keystrokes, and on Enter "works" for ~2 s (spinner output) before firing Stop.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
// A transcript in Claude Code's JSONL shape, so evals/run.mjs can be dry-run without spending real usage.
const transcript = path.join(os.tmpdir(), `fake-claude-${process.pid}.jsonl`)
const record = (type, content) => fs.appendFileSync(transcript, JSON.stringify({ type, message: { role: type, content } }) + '\n')

const argv = process.argv.slice(2)
const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
const out = (s) => process.stdout.write(s)
const settings = JSON.parse(arg('--settings') ?? '{}')
const mcp = JSON.parse(arg('--mcp-config') ?? '{}')

function hook(ev, body) {
  const cmd = (ev === 'PreToolUse' ? settings.hooks?.PreToolUse?.[0] : settings.hooks?.[ev]?.[0])?.hooks?.[0]?.command
  if (!cmd) return ''
  try { return execFileSync('/bin/sh', ['-c', cmd], { input: JSON.stringify({ hook_event_name: ev, transcript_path: transcript, ...body }), encoding: 'utf8', timeout: 5000 }) } catch { return '' }
}

const url = mcp.mcpServers?.studio?.url
let tools = 'none'
try {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) })
  tools = String((await r.json()).result.tools.length)
} catch (e) { tools = `error ${e.message}` }
out(`FAKE CLAUDE strict=${argv.includes('--strict-mcp-config')} tools=${tools} allow=${settings.permissions?.allow?.join(',')}\r\n> `)
hook('SessionStart', { source: 'startup' })
// Like the real CLI: when killed, it runs the SessionEnd hook late, after a restarted session may already be up.
for (const sig of ['SIGHUP', 'SIGTERM']) process.on(sig, () => setTimeout(() => { hook('SessionEnd', { reason: 'other' }); process.exit(0) }, 1500))

let buf = '', busy = false
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', async (d) => {
  d = d.replace(/\x1b\[20[01]~/g, '')
  for (const ch of d) {
    if (ch === '\x03') process.exit(0)
    if (ch !== '\r') { buf += ch; out(ch); continue }
    const prompt = buf; buf = ''
    if (busy) { out('\r\n[ignored: busy]\r\n'); continue }
    busy = true
    let ctx = ''
    try { ctx = JSON.parse(hook('UserPromptSubmit', { prompt })).hookSpecificOutput.additionalContext } catch {}
    record('user', prompt)
    record('assistant', [{ type: 'text', text: `Okay. What do you think? (${prompt.length} chars)` }])
    out(`\r\nPROMPT: ${prompt}\r\nCONTEXT: ${ctx.replace(/\n/g, ' | ')}\r\n`)
    for (let i = 0; i < 10; i++) { out(`\r${'|/-\\'[i % 4]} working`); await new Promise((r) => setTimeout(r, 200)) }
    out(`\r\nANSWER: done (${prompt.length} chars)\r\n> `)
    busy = false
    hook('Stop', {})
  }
})
