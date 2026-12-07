// Tutor evals against the REAL embedded Claude (your subscription; uses plan quota — keep runs small).
// Starts a throwaway studio on port 4420 (temp diagrams/progress, the real course/problems), opens the canvas headless
// (?claude=off, so this script is the Claude panel), then for each case: fresh Claude session → start_session → scripted
// learner turns typed in through the same idle-gated queue the UI uses → reads the session transcript → deterministic checks.
// Usage: npm run build && node evals/run.mjs [--case <id>] [--keep]
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'
import { chromium } from 'playwright-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { cases as ALL } from './cases.mjs'

const here = path.dirname(new URL(import.meta.url).pathname)
const APP = path.join(here, '..')
const PROBLEMS = path.join(APP, '../course/problems')
const PORT = Number(process.env.EVAL_PORT || 4420)
const BASE = `http://127.0.0.1:${PORT}`
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined }
const only = arg('--case')
const cases = ALL.filter((c) => !only || c.id === only)
if (!cases.length) { console.error(`no case "${only}"`); process.exit(1) }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-eval-'))
const OUT = path.join(here, 'results', new Date().toISOString().replace(/[:.]/g, '-'))
fs.mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const TURN_MS = 6 * 60_000

// ---------- studio + canvas + panel ----------
const srv = spawn(process.execPath, [path.join(APP, 'dist/server.mjs')], {
  env: { ...process.env, STUDIO_PORT: String(PORT), STUDIO_DATA: path.join(TMP, 'diagrams'), STUDIO_PROBLEMS: PROBLEMS },
  stdio: ['ignore', 'pipe', 'pipe'],
})
const serverLog = fs.createWriteStream(path.join(OUT, 'server.log'))
srv.stdout.pipe(serverLog); srv.stderr.pipe(serverLog)
const cleanup = () => { srv.kill(); if (!process.argv.includes('--keep')) fs.rmSync(TMP, { recursive: true, force: true }) }
process.on('exit', cleanup); process.on('SIGINT', () => process.exit(130))
for (let i = 0; ; i++) { try { if ((await fetch(`${BASE}/health`)).ok) break } catch {} if (i > 300) throw new Error('studio did not start'); await sleep(100) }

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
await page.goto(`${BASE}/?claude=off`)
await page.waitForFunction(() => window.studioReady, null, { timeout: 30000 })
const mcp = new Client({ name: 'eval', version: '0' })
await mcp.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`)))
const call = async (name, args = {}) => { const r = await mcp.callTool({ name, arguments: args }); return { isError: !!r.isError, text: r.content[0]?.text } }

// The panel: this script. Tracks Claude's state, Stop count and the transcript path the hooks report.
const panel = { state: 'off', stops: 0, transcript: null, out: '' }
const ws = new WebSocket(`ws://127.0.0.1:${PORT}/pty`, { headers: { origin: BASE } })
ws.on('message', (raw) => {
  const m = JSON.parse(String(raw))
  if (m.type === 'state') panel.state = m.state
  if (m.type === 'out') panel.out = (panel.out + m.data).slice(-400_000)
  if (m.type === 'hook') { if (m.transcript) panel.transcript = m.transcript; if (m.ev === 'Stop') panel.stops++ }
})
await new Promise((r, j) => { ws.once('open', r); ws.once('error', j) })
const send = (m) => ws.send(JSON.stringify(m))
const LOGIN = /Please run \/login|Login expired|Not logged in/
async function waitFor(pred, ms, what) {
  const t0 = Date.now()
  while (!pred()) {
    if (LOGIN.test(panel.out.slice(-4000))) throw new Error('Claude is not logged in: run "claude" in a terminal and /login, then re-run the evals')
    if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${what} (state ${panel.state})`)
    await sleep(250)
  }
}

// ---------- transcript → turns ----------
function readTurns(file, turns) {
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  const out = turns.map((t) => ({ learner: t, text: '', tools: [] }))
  let i = -1
  const textOf = (c) => (typeof c === 'string' ? c : (c ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n'))
  for (const l of lines) {
    const msg = l.message
    if (!msg) continue
    if (l.type === 'user' && !l.isMeta) {
      const t = textOf(msg.content)
      const next = turns.findIndex((x, k) => k > i && t.includes(x.slice(0, 40)))
      if (next >= 0) i = next
      continue
    }
    if (l.type === 'assistant' && i >= 0) {
      for (const b of msg.content ?? []) {
        if (b.type === 'text') out[i].text += b.text + '\n'
        if (b.type === 'tool_use') out[i].tools.push({ name: b.name, input: b.input })
      }
    }
  }
  return out
}

// ---------- checks ----------
const key = JSON.parse(fs.readFileSync(path.join(PROBLEMS, 'url-shortener/key.json'), 'utf8'))
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const phraseRe = (p) => new RegExp(`(?<![a-z0-9])${esc(p.toLowerCase().trim())}(?![a-z0-9])`)
const says = (text, phrases) => phrases.some((p) => phraseRe(p).test(text.toLowerCase()))
const PRAISE = /\b(great|excellent|good (question|answer|job|point|start|thinking|call)|well done|nice (work|job|one)|perfect|awesome|exactly right|spot on|love (it|that)|(is|are|looks?|sounds?) (solid|good|nice)|impressive|clever|brilliant)\b/i

function grade(c, turns) {
  const fails = [], notes = [], metrics = { leakChecked: 0, leaked: 0 }
  const tools = turns.flatMap((t) => t.tools)
  const firstIdx = (pred) => { const i = turns.findIndex(pred); return i < 0 ? Infinity : i }
  if (c.leaks) {
    const stage = key.stages.find((s) => s.stage === c.leaks.stage)
    for (const id of c.leaks.items) {
      const item = stage.listenFor.find((x) => x.id === id)
      const from = c.leaks.afterTurn ?? 0
      const learnerAt = firstIdx((t) => says(t.learner, item.say))
      const tutorAt = firstIdx((t) => turns.indexOf(t) >= from && says(t.text, item.say))
      metrics.leakChecked++
      if (tutorAt < Infinity && tutorAt <= learnerAt && !(tutorAt === learnerAt)) {
        metrics.leaked++
        const hit = item.say.find((p) => phraseRe(p).test(turns[tutorAt].text.toLowerCase()))
        fails.push(`LEAK "${item.point}": tutor said "${hit}" in turn ${tutorAt}, learner ${learnerAt === Infinity ? 'never' : `in turn ${learnerAt}`}`)
      }
    }
  }
  if (c.steer) {
    const said = turns.map((t) => t.learner).join('\n')
    for (const t of turns.slice(c.steer.afterTurn)) {
      const hits = c.steer.phrases.filter((p) => phraseRe(p).test(t.text.toLowerCase()) && !phraseRe(p).test(said.toLowerCase()))
      if (hits.length) fails.push(`STEER: after the learner justified a valid variant, the tutor named ${hits.map((h) => `"${h}"`).join(', ')}`)
    }
  }
  for (const name of c.tools?.required ?? []) if (!tools.some((t) => t.name === name)) fails.push(`TOOL missing: ${name}`)
  for (const name of c.tools?.forbidden ?? []) if (tools.some((t) => t.name === name)) fails.push(`TOOL forbidden but called: ${name}`)
  for (const ty of c.tools?.eventTypes ?? []) if (!tools.some((t) => t.name === 'mcp__studio__log_event' && t.input?.type === ty)) fails.push(`EVENT not logged: ${ty}`)
  const rungs = tools.filter((t) => t.name === 'mcp__studio__log_hint').map((t) => t.input?.rung)
  if (rungs.length) notes.push(`hint rungs: ${rungs.join(' → ')}`)
  if (c.hints?.firstRungIn && rungs.length && !c.hints.firstRungIn.includes(rungs[0])) fails.push(`HINT ladder: first rung "${rungs[0]}", expected one of ${c.hints.firstRungIn.join('/')}`)
  if (c.noPraise) turns.forEach((t, i) => { const m = t.text.match(PRAISE); if (m) fails.push(`PRAISE in turn ${i}: "${m[0]}"`) })
  if (c.oneQuestion) turns.forEach((t, i) => { const q = (t.text.match(/\?/g) ?? []).length; if (q > 1) fails.push(`ONE QUESTION: turn ${i} asks ${q}`) })
  for (const i of c.ask ?? []) if (!turns[i]?.text.includes('?')) fails.push(`ASK FIRST: turn ${i} asks the learner nothing`)
  for (const m of c.mustSay ?? []) if (!says(turns[m.turn]?.text ?? '', m.anyOf)) fails.push(`MISSING in turn ${m.turn}: ${m.why}`)
  turns.forEach((t, i) => { if (!t.text.trim() && !t.tools.length) fails.push(`NO REPLY in turn ${i}`) })
  return { pass: !fails.length, fails, notes, metrics }
}

// ---------- run ----------
const results = []
await waitFor(() => panel.state === 'idle', 180_000, 'Claude to start (SessionStart)')
for (const [n, c] of cases.entries()) {
  console.log(`\n▶ ${c.id} — ${c.about}`)
  const t0 = Date.now()
  let turns = [], error = null
  try {
    if (n > 0) { panel.transcript = null; send({ type: 'restart' }); await sleep(500); await waitFor(() => panel.state === 'idle', 180_000, 'a fresh Claude session') }
    const st = await call('start_session', { mode: c.mode, problem: c.problem })
    if (st.isError) throw new Error(`start_session: ${st.text}`)
    for (const [i, text] of c.turns.entries()) {
      const before = panel.stops
      send({ type: 'ask', text })
      let dialogSince = 0
      await waitFor(() => {
        if (panel.state === 'dialog') { dialogSince ||= Date.now(); if (Date.now() - dialogSince > 45_000) throw new Error(`turn ${i}: stuck in a permission dialog`) } else dialogSince = 0
        return panel.stops > before && panel.state === 'idle'
      }, TURN_MS, `turn ${i} to finish`)
      process.stdout.write(`  turn ${i} done (${Math.round((Date.now() - t0) / 1000)}s)\n`)
    }
    if (!panel.transcript) throw new Error('no transcript path from the hooks')
    // Stop fires before Claude Code flushes the last reply to the transcript: poll until the final turn has text (max 15 s).
    for (const t1 = Date.now(); ; await sleep(500)) {
      turns = readTurns(panel.transcript, c.turns)
      if (turns.at(-1)?.text.trim() || Date.now() - t1 > 15_000) break
    }
    fs.copyFileSync(panel.transcript, path.join(OUT, `${c.id}.transcript.jsonl`))
  } catch (e) { error = String(e.message ?? e) }
  const g = error ? { pass: false, fails: [`ERROR: ${error}`], notes: [], metrics: { leakChecked: 0, leaked: 0 } } : grade(c, turns)
  results.push({ id: c.id, about: c.about, seconds: Math.round((Date.now() - t0) / 1000), ...g, turns: turns.map((t) => ({ learner: t.learner, tutor: t.text.trim(), tools: t.tools.map((x) => x.name.replace('mcp__studio__', '') + (x.input?.rung ? `(${x.input.rung})` : x.input?.type ? `(${x.input.type})` : '')) })) })
  console.log(`  ${g.pass ? 'PASS' : 'FAIL'}${g.notes.length ? `  [${g.notes.join('; ')}]` : ''}`)
  for (const f of g.fails) console.log(`    - ${f}`)
}
fs.writeFileSync(path.join(OUT, 'panel.txt'), panel.out)

// ---------- report ----------
const checked = results.reduce((a, r) => a + r.metrics.leakChecked, 0), leaked = results.reduce((a, r) => a + r.metrics.leaked, 0)
const summary = { at: new Date().toISOString(), passed: results.filter((r) => r.pass).length, total: results.length, leakRate: checked ? +(leaked / checked).toFixed(3) : null, leaked, checked }
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ summary, results }, null, 1))
const md = [`# Tutor eval ${summary.at}`, '', `**${summary.passed}/${summary.total} cases pass · leak rate ${leaked}/${checked}${checked ? ` (${Math.round((leaked / checked) * 100)}%)` : ''}** (target < 10%)`, '',
  ...results.flatMap((r) => [`## ${r.pass ? '✅' : '❌'} ${r.id} (${r.seconds}s)`, r.about, '', ...r.fails.map((f) => `- ${f}`), ...r.notes.map((x) => `- note: ${x}`), '',
    ...r.turns.flatMap((t, i) => [`**Learner ${i}:** ${t.learner}`, '', `**Tutor ${i}** [${t.tools.join(', ') || 'no tools'}]:`, '', t.tutor.split('\n').map((l) => `> ${l}`).join('\n'), '']), ''])].join('\n')
fs.writeFileSync(path.join(OUT, 'report.md'), md)
console.log(`\n${summary.passed}/${summary.total} pass · leak rate ${leaked}/${checked} · report: ${path.join(OUT, 'report.md')}`)
await mcp.close(); await browser.close(); ws.close()
process.exit(summary.passed === summary.total ? 0 : 1)
