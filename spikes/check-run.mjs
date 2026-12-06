// Grades the combined real-Claude run (spikes a, b, d, e, f) from a-pty/hook-events.log.
// Usage: node spikes/check-run.mjs  (after a session started by spikes/dev.mjs). It only reads files.
// Looks at the most recent embedded session: events since the last SessionStart.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
const LOG = process.env.HOOK_LOG || path.join(here, 'a-pty/hook-events.log') // HOOK_LOG: test override
if (!fs.existsSync(LOG)) { console.log(`No ${LOG} yet. Run node spikes/dev.mjs and use the embedded Claude first.`); process.exit(1) }

const all = fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })
const start = all.map((e) => e.ev).lastIndexOf('SessionStart')
if (start < 0) { console.log('No SessionStart in the log: the embedded claude never ran our hooks.'); process.exit(1) }
// Server-side events (_state/_ask/_inject) logged just before SessionStart belong to this run too, but only within 60 s
// (older ones are from an earlier server run, e.g. a self-test).
let from = start
const t0 = Date.parse(all[start].t)
while (from > 0 && all[from - 1].ev.startsWith('_') && t0 - Date.parse(all[from - 1].t) < 60_000) from--
const ev = all.slice(from)
const of = (name) => ev.filter((e) => e.ev === name)
const tool = (e) => e.body?.tool_name ?? ''

const rows = []
const grade = (spike, status, detail) => rows.push({ spike, status, detail })

// The transcript holds what Claude actually saw and said (path comes from the hook payloads).
const transcriptPath = ev.map((e) => e.body?.transcript_path).find(Boolean)
const transcript = transcriptPath && fs.existsSync(transcriptPath) ? fs.readFileSync(transcriptPath, 'utf8') : ''

// (a) Claude runs in the browser terminal with your login: it answered at least one prompt.
const prompts = of('UserPromptSubmit').length
const answered = ev.some((e, i) => e.ev === 'Stop' && ev.slice(0, i).some((x) => x.ev === 'UserPromptSubmit'))
grade('(a) claude in the browser, logged in', answered ? 'PASS' : prompts ? 'FAIL' : 'NOT RUN',
  answered ? `${prompts} prompt(s) answered (an unauthenticated claude can't answer)` : prompts ? 'prompt sent but Claude never finished a turn' : 'no prompt sent yet')

// (b) Injection gate: every injection happened while idle, and at least one ask was held back during busy/dialog.
const injects = of('_inject'), asks = of('_ask')
const badInject = injects.filter((e) => e.body.state !== 'idle')
const heldBusy = asks.filter((e) => e.body.state === 'busy').length
const heldDialog = asks.filter((e) => e.body.state === 'dialog').length
grade('(b) ask button waits for idle', !asks.length ? 'NOT RUN' : badInject.length ? 'FAIL' : heldBusy + heldDialog ? (heldDialog ? 'PASS' : 'PARTIAL') : 'NOT RUN',
  !asks.length ? 'Ask button not used' : badInject.length ? `${badInject.length} injection(s) outside idle` :
    `${asks.length} ask(s): ${heldBusy} held while busy, ${heldDialog} held during a dialog, ${injects.length} injected when idle` +
    (heldDialog ? '' : ' (also try one while a permission dialog is open)') + '. Confirm no text landed inside a dialog.')

// (d) Claude called the studio MCP tools, without a permission dialog for them.
const studioCalls = of('PostToolUse').filter((e) => tool(e).startsWith('mcp__studio__'))
const studioPrompts = [...of('PermissionRequest'), ...of('Notification')].filter((e) => /mcp__studio__|studio/.test(tool(e) || e.body?.message || ''))
const drew = studioCalls.filter((e) => tool(e) === 'mcp__studio__apply_diagram' && /drawn\\*"\s*:\s*true/.test(JSON.stringify(e.body.tool_response ?? '')))
grade('(d) Claude → studio MCP → canvas', drew.length && !studioPrompts.length ? 'PASS' : studioCalls.length ? 'PARTIAL' : 'NOT RUN',
  studioCalls.length ? `${studioCalls.map(tool).map((t) => t.replace('mcp__studio__', '')).join(', ')}; ${drew.length} diagram(s) drawn; ${studioPrompts.length} permission prompt(s) for studio tools`
    : 'no studio tool calls (was the studio server approved? see `claude mcp list` in a-pty/workspace)')

// (e) Our UserPromptSubmit hook ran next to lean-ctx's global one, and its context reached Claude.
const settings = (() => { try { return fs.readFileSync(path.join(os.homedir(), '.claude/settings.json'), 'utf8') } catch { return '' } })()
const leanHook = /lean-ctx[^"]*hook/.test(settings)
const ctxSeen = transcript.includes('[canvas: L1-master')
grade('(e) our hook alongside lean-ctx', prompts && ctxSeen ? 'PASS' : prompts ? 'PARTIAL' : 'NOT RUN',
  `${prompts} UserPromptSubmit hook call(s); lean-ctx global hook ${leanHook ? 'present' : 'NOT found (test is weaker)'}; ` +
  `canvas context ${ctxSeen ? 'found in the transcript' : transcript ? 'NOT in the transcript' : 'unchecked (transcript not found)'}`)

// (f) Our project skills beat the global interview-mentor / excalidraw ones.
const skills = of('PostToolUse').filter((e) => tool(e) === 'Skill').map((e) => e.body.tool_input?.skill ?? e.body.tool_input?.command ?? '?')
const ours = skills.filter((s) => /studio-(tutor|draw)/.test(s))
const theirs = skills.filter((s) => /interview-mentor|excalidraw|architecture-partner/.test(s))
const markers = ['[studio-tutor]', '[studio-draw]'].filter((m) => transcript.includes(m))
grade('(f) our skills win', theirs.length ? 'FAIL' : ours.length ? (ours.some((s) => s.includes('tutor')) && ours.some((s) => s.includes('draw')) ? 'PASS' : 'PARTIAL') : 'NOT RUN',
  `skills fired: ${skills.join(', ') || 'none'}${markers.length ? `; markers seen: ${markers.join(' ')}` : ''}`)

const w = Math.max(...rows.map((r) => r.spike.length))
console.log(`Session ${ev[0].t} → ${ev.at(-1).t}, ${ev.length} events${transcriptPath ? '' : ' (no transcript path)'}\n`)
for (const r of rows) console.log(`${r.spike.padEnd(w)}  ${r.status.padEnd(8)} ${r.detail}`)
process.exit(rows.some((r) => r.status === 'FAIL') ? 1 : 0)
