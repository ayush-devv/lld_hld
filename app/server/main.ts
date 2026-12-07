// Interview Studio server (P1). One port serves everything:
//   GET  /            the canvas app (built into dist/web)
//   POST /mcp         MCP tools for Claude Code (Streamable HTTP, stateless)
//   WS   /canvas      the canvas tab: loads/saves diagrams, executes tool calls
//   WS   /pty         the Claude panel: the embedded `claude` terminal (claude.ts)
//   POST /hook/:event Claude Code hooks (token-authenticated) report idle/busy/dialog and fetch the canvas context
//   GET  /health      { canvas, current, claude }
// State lives on disk (store.ts); the canvas is a view that loads from and saves to the server.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { WebSocketServer, type WebSocket } from 'ws'
import { z } from 'zod'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { ICON_TYPES, type DiagramSpec } from '../shared/types'
import { validateSpec } from '../shared/validate'
import { L1_MASTER } from '../shared/l1-master'
import { ID_RE, Store, type CanvasState } from './store'
import { createClaude, type CanvasContext } from './claude'
import { Course, MODES, RUNGS, type Mode } from './course'
import { STAGES } from '../shared/problem'

const here = path.dirname(new URL(import.meta.url).pathname) // dist/ when bundled
const PORT = Number(process.env.STUDIO_PORT || 4400)
const DATA = path.resolve(process.env.STUDIO_DATA || path.join(here, '../../course/diagrams'))
const WEB = path.join(here, 'web')
const ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]) // canvas WS: our own page only
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]) // DNS-rebinding guard
const CALL_TIMEOUT_MS = 20_000
const URL_HINT = `http://127.0.0.1:${PORT}`
const WORKSPACE = path.resolve(process.env.STUDIO_WORKSPACE || path.join(here, '../workspace'))
const PROBLEMS = path.resolve(process.env.STUDIO_PROBLEMS || path.join(DATA, '../problems'))
const PROGRESS = path.resolve(process.env.STUDIO_PROGRESS || path.join(DATA, '../progress'))

const store = new Store(DATA)
if (!store.list().length) { store.putSpec(L1_MASTER); store.current = L1_MASTER.id } // first run: the L1 lesson
const course = new Course(PROBLEMS, PROGRESS, store)
const claude = createClaude({ port: PORT, workspace: WORKSPACE, bin: process.env.CLAUDE_BIN, mcpUrl: `${URL_HINT}/mcp`, sessionLine: () => sessionLine() })

/** Prepended to every prompt's canvas context: mode, problem, stage, clock, hints. The clock is the server's, not Claude's. */
function sessionLine(): string {
  const s = course.session()
  if (s.mode === 'free' || !s.problem) return '[studio: free mode, no problem open]'
  const p = course.get(s.problem)
  const parts = [`mode ${s.mode}`, `problem ${s.problem} "${p?.problem.title ?? ''}"`]
  if (s.stage) parts.push(`stage ${s.stage}`)
  if (s.mode !== 'learn' && s.startedAt) {
    const sec = Math.max(0, Math.round((Date.now() - Date.parse(s.startedAt)) / 1000)), mm = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`
    parts.push(`elapsed ${mm(sec)}${s.mode === 'mock' && p ? ` of ${p.problem.minutes}:00` : ''}`)
  }
  parts.push(`hints used ${s.hints} (floor: ${course.floor()})`)
  return `[studio: ${parts.join(' · ')}]`
}

// ---------- canvas link (one tab; a newer tab replaces the older one) ----------
let canvas: WebSocket | null = null
const pending = new Map<string, (m: Record<string, unknown>) => void>()
const send = (ws: WebSocket, msg: unknown) => ws.send(JSON.stringify(msg))
const openMsg = (id: string) => ({ type: 'open', diagram: store.get(id), list: store.list() })
const sessionMsg = () => ({ type: 'session', session: course.session(), problems: course.list(), floor: course.floor() })
const pushSession = () => { if (canvas?.readyState === 1) send(canvas, sessionMsg()) }

/** Switch mode/problem (from the UI or Claude): open that mode's diagram on the canvas. */
function startSession(mode: Mode, problem?: string) {
  const { state, diagram } = course.start(mode, problem)
  if (diagram) {
    store.current = diagram
    if (canvas?.readyState === 1) {
      send(canvas, openMsg(diagram))
      // A lesson always starts at step 1: showing the finished diagram first would give the answers away before the learner tries.
      if (mode === 'learn') canvasCall('reveal_step', { n: 1 }).catch((e) => console.log(`[course] reveal failed: ${(e as Error).message}`))
    }
  }
  pushSession()
  return { ...state, diagram }
}

function canvasCall(type: string, payload: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  if (!canvas || canvas.readyState !== 1) return Promise.reject(new Error(`The canvas is not open. Ask the user to open Interview Studio (${URL_HINT}).`))
  const id = randomUUID()
  send(canvas, { rpc: id, type, ...payload })
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { pending.delete(id); reject(new Error(`canvas did not answer "${type}" within ${CALL_TIMEOUT_MS / 1000}s`)) }, CALL_TIMEOUT_MS)
    pending.set(id, (m) => { clearTimeout(t); resolve(m) })
  })
}

// Messages the canvas sends on its own (not replies).
function onCanvasMessage(ws: WebSocket, m: Record<string, unknown>) {
  if (typeof m.reply === 'string') { pending.get(m.reply)?.(m); pending.delete(m.reply); return }
  if (m.type === 'save') {
    const id = String(m.id), st = m.state as CanvasState
    if (!ID_RE.test(id) || !st || typeof st.step !== 'number' || typeof st.document?.store !== 'object' || !st.document.schema) {
      console.log('[canvas] rejected malformed save'); return
    }
    try { store.putCanvas(id, st) } catch (e) { console.log(`[canvas] save failed: ${(e as Error).message}`) }
    return
  }
  if (m.type === 'context' && m.context && typeof m.context === 'object') { claude.setContext(m.context as CanvasContext); return }
  if (m.type === 'mode_request') {
    const mode = MODES.find((x) => x === m.mode)
    if (!mode) return
    try { startSession(mode, typeof m.problem === 'string' ? m.problem : undefined) } catch (e) { send(ws, { type: 'error', error: (e as Error).message }) }
    return
  }
  if (m.type === 'open_request' && typeof m.id === 'string' && store.get(m.id)) { store.current = m.id; send(ws, openMsg(m.id)) }
}

// ---------- MCP tools ----------
const idS = z.string().regex(ID_RE, 'id: letters, digits, dashes (max 64)')
const stepS = z.number().int().positive()
const specSchema = z.object({
  id: idS, title: z.string(), direction: z.enum(['RIGHT', 'DOWN']).optional(),
  steps: z.array(z.object({ n: stepS, title: z.string() })).min(1),
  groups: z.array(z.object({ id: idS, label: z.string(), parent: idS.optional() })),
  nodes: z.array(z.object({ id: idS, type: z.enum(ICON_TYPES), label: z.string(), tech: z.string().optional(), group: idS.optional(), step: stepS, until: stepS.optional() })).min(1),
  edges: z.array(z.object({ id: idS, from: idS, to: idS, label: z.string().optional(), async: z.boolean().optional(), step: stepS, until: stepS.optional() })),
})
type Content = { content: { type: 'text'; text: string }[]; isError: boolean }
const text = (obj: unknown, isError = false): Content => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 1) }], isError })
const guarded = <A,>(fn: (a: A) => Promise<Content>) => async (a: A) => { try { return await fn(a) } catch (e) { return text(String((e as Error).message ?? e), true) } }

function buildMcp() {
  const s = new McpServer({ name: 'studio', version: '0.1.0' })
  s.registerTool('apply_diagram', {
    title: 'Draw or update a diagram',
    description: 'Send a semantic diagram spec (NO coordinates). It is validated, laid out (ELK) and drawn as icon cards, groups and routed edges, ' +
      'then checked for overlaps and edges crossing cards. Sending a spec whose id already exists UPDATES that diagram in place: existing ' +
      'nodes keep their positions (including ones the user moved), new nodes are placed next to their neighbours, removed ones disappear, and ' +
      "the user's own drawing is kept. A new id creates a new diagram and opens it. On validation errors nothing changes and machine-readable " +
      'errors come back: fix them and call again. Every node/edge has a step (first lesson step it appears) and optional until (step it disappears).',
    inputSchema: { spec: specSchema },
  }, guarded(async ({ spec }: { spec: DiagramSpec }) => {
    const errors = validateSpec(spec)
    if (errors.length) return text({ drawn: false, errors }, true)
    // Canvas roles by mode (PRODUCT #9), enforced in code: in a Mock the candidate draws and Claude only observes.
    if (course.session().mode === 'mock') return text({ drawn: false, error: 'Mock interview in progress: the candidate draws, you only observe. Do not draw; ask a question instead.' }, true)
    if (!canvas || canvas.readyState !== 1) {
      store.putSpec(spec); store.current = spec.id
      return text({ drawn: false, stored: true, note: `Saved. The canvas is not open, so it will be laid out and drawn when the user opens ${URL_HINT}.` })
    }
    const prev = store.get(spec.id)
    // Write the (already validated) spec BEFORE the canvas draws: the canvas saves canvas.json as soon as it has drawn, and the
    // server only accepts canvas saves for diagrams whose spec exists. The spec is the source of truth either way: if drawing
    // fails, the next load reconciles the canvas with it.
    store.putSpec(spec); store.current = spec.id
    const r = await canvasCall('apply_diagram', { spec, canvas: prev?.canvas ?? null })
    if (!r.ok) return text({ drawn: false, errors: r.errors }, true)
    return text({ drawn: true, ...(r.report as object) })
  }))
  // ----- course tools (P3) -----
  s.registerTool('list_problems', {
    title: 'List practice problems',
    description: 'Practice problems with a lesson and an answer key (id, title, level, mock length), plus the current session.',
    inputSchema: {},
  }, guarded(async () => text({ session: course.session(), problems: course.list() })))
  s.registerTool('start_session', {
    title: 'Start a Learn / Design / Mock session',
    description: 'Switch the studio to a mode for a problem and open its canvas: learn (lesson diagram, revealed step by step), design ' +
      '(the learner\'s own canvas; you scribe only what they say), mock (the learner draws; you only observe and ask), or free. ' +
      'Only call this when the learner asks to start or switch; the UI can also start sessions.',
    inputSchema: { mode: z.enum(MODES), problem: z.string().optional() },
  }, guarded(async ({ mode, problem }: { mode: Mode; problem?: string }) => text(startSession(mode, problem))))
  s.registerTool('get_problem', {
    title: 'Read the problem, lesson and hidden answer key',
    description: 'Everything for the current (or given) problem. HIDDEN from the learner: never quote the key, baseline, variants or ' +
      'listen-for points; use them to judge answers and pick the next probe or hint. Learn: the lesson beats + recall questions. ' +
      'Design/Mock: the active scenario (numbers to give when asked, curveball), facts, stages with probes and common mistakes.',
    inputSchema: { id: z.string().optional() },
  }, guarded(async ({ id }: { id?: string }) => {
    const s = course.session(), pid = id ?? s.problem
    const p = pid ? course.get(pid) : undefined
    if (!p) return text(`no problem "${pid ?? ''}" (see list_problems)`, true)
    const { references: _hidden, ...key } = p.key // reference diagrams are revealed after the session (P4), not before
    const scenario = key.scenarios.find((x) => x.id === s.scenario) ?? key.scenarios[0]
    const base = { session: s, hintFloor: course.floor(), problem: p.problem }
    if (s.mode === 'learn' || s.mode === 'free') return text({ ...base, lesson: p.lesson, key: { crux: key.crux, stages: key.stages, acceptableVariants: key.acceptableVariants, redFlags: key.redFlags } })
    return text({ ...base, scenario, key: { ...key, scenarios: undefined } })
  }))
  s.registerTool('set_stage', {
    title: 'Move to the next interview stage',
    description: `Design/Mock: record that the learner has moved to a stage (${STAGES.join(' → ')}), with a one-line summary of what they ` +
      'covered. In Design, move on only when the stage goal is met or the learner chooses to move on.',
    inputSchema: { stage: z.enum(STAGES), summary: z.string() },
  }, guarded(async ({ stage, summary }: { stage: (typeof STAGES)[number]; summary: string }) => { course.setStage(stage, summary); pushSession(); return text({ ok: true, session: course.session() }) }))
  s.registerTool('log_hint', {
    title: 'Record a hint before giving it',
    description: `Call BEFORE giving any hint. Rungs, least to most revealing: ${RUNGS.join(' → ')} (reask = re-ask the requirement; ` +
      'narrow = narrow the area; tension = name the tension, not the answer; binary = offer two options; partial = fill-in-the-blank; ' +
      'worked = worked example). Always start at the lowest rung that could work. A rung below the mode\'s floor is refused: then do not give it.',
    inputSchema: { rung: z.enum(RUNGS), topic: z.string() },
  }, guarded(async ({ rung, topic }: { rung: (typeof RUNGS)[number]; topic: string }) => { const r = course.hint(rung, topic); pushSession(); return text(r, !r.ok) }))
  s.registerTool('log_event', {
    title: 'Record a learning event',
    description: 'mistake = the learner made one of the key\'s common mistakes or a new one (detail: what); leak = YOU named something the ' +
      'learner had not said yet (detail: what; be honest, it discounts the score); recall = a recall answer (correct: true/false); note = anything worth remembering for the next session.',
    inputSchema: { type: z.enum(['mistake', 'leak', 'recall', 'note']), detail: z.string(), correct: z.boolean().optional() },
  }, guarded(async (ev: { type: string; detail: string; correct?: boolean }) => { course.log(ev); return text({ ok: true }) }))
  s.registerTool('get_progress', {
    title: 'Read learning progress',
    description: 'Per problem: sessions, modes done, recent mistakes, hints used, leaks, recall score. Use it to open a session with the learner\'s weak spots.',
    inputSchema: {},
  }, guarded(async () => text(course.progress())))
  s.registerTool('get_canvas', {
    title: 'Read the canvas',
    description: 'Semantic graph of everything on the open diagram, including shapes the USER drew (icon cards, arrows, text, freehand): ' +
      "nodes, frames, edges (from → to), the current step and the current selection. Use it before critiquing the user's drawing or answering about a node.",
    inputSchema: {},
  }, guarded(async () => text((await canvasCall('get_canvas')).graph)))
  s.registerTool('highlight', {
    title: 'Highlight nodes',
    description: 'Select and zoom to the given node/edge ids (ids from get_canvas) so the user sees what you are talking about.',
    inputSchema: { ids: z.array(z.string()).min(1) },
  }, guarded(async ({ ids }: { ids: string[] }) => { const r = await canvasCall('highlight', { ids }); return text(r, !r.ok) }))
  s.registerTool('reveal_step', {
    title: 'Reveal a lesson step',
    description: 'Show the diagram as it is at step n (elements with step <= n). Nothing moves; elements only appear/disappear.',
    inputSchema: { n: stepS },
  }, guarded(async ({ n }: { n: number }) => { const r = await canvasCall('reveal_step', { n }); return text(r, !r.ok) }))
  s.registerTool('list_diagrams', {
    title: 'List diagrams',
    description: 'All saved diagrams (id, title, last change) and which one is open.',
    inputSchema: {},
  }, guarded(async () => text({ current: store.current, diagrams: store.list() })))
  s.registerTool('open_diagram', {
    title: 'Open a diagram',
    description: 'Switch the canvas to a saved diagram by id (see list_diagrams). The current one is already saved.',
    inputSchema: { id: idS },
  }, guarded(async ({ id }: { id: string }) => {
    if (!store.get(id)) return text(`no diagram "${id}" (see list_diagrams)`, true)
    store.current = id
    if (canvas?.readyState === 1) send(canvas, openMsg(id))
    return text({ opened: id, canvasOpen: canvas?.readyState === 1 })
  }))
  return s
}

// ---------- HTTP ----------
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png' }
function serveStatic(req: http.IncomingMessage, res: http.ServerResponse) {
  const u = decodeURIComponent((req.url ?? '/').split('?')[0])
  const file = path.normalize(path.join(WEB, u === '/' ? 'index.html' : u))
  if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end('not found'); return }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': u.startsWith('/assets/') ? 'max-age=31536000, immutable' : 'no-cache' })
  fs.createReadStream(file).pipe(res)
}

const httpServer = http.createServer(async (req, res) => {
  if (!HOSTS.has(req.headers.host ?? '')) { res.writeHead(403).end('bad host'); return }
  const url = (req.url ?? '/').split('?')[0]
  if (url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ canvas: canvas?.readyState === 1, current: store.current, claude: claude.state() })); return }
  const hookEv = /^\/hook\/([A-Za-z]{1,40})$/.exec(url)?.[1]
  if (url !== '/mcp' && !hookEv) { if (req.method === 'GET') serveStatic(req, res); else res.writeHead(405).end(); return }
  if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }).end(); return } // stateless MCP: no SSE stream / sessions
  // Browsers attach Origin to cross-site POSTs; Claude Code and curl don't. A foreign page must not drive the tools or fake hooks.
  if (req.headers.origin && !ORIGINS.has(req.headers.origin)) { res.writeHead(403).end('bad origin'); return }
  let body = ''
  for await (const chunk of req) { body += chunk; if (body.length > 2_000_000) { res.writeHead(413).end(); return } }
  let json: unknown
  try { json = JSON.parse(body) } catch { res.writeHead(400).end('bad json'); return }
  if (hookEv) {
    const tok = req.headers['x-studio-token']
    const [code, out] = claude.hook(hookEv, typeof tok === 'string' ? tok : undefined, (json && typeof json === 'object' ? json : {}) as Record<string, unknown>)
    res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(out)); return
  }
  const server = buildMcp()
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => { void transport.close(); void server.close() })
  await server.connect(transport)
  const method = (json as { method?: string })?.method; if (method && !method.startsWith("notifications/")) console.log(`[mcp] ${method}`)
  await transport.handleRequest(req, res, json)
})

const wss = new WebSocketServer({ noServer: true, maxPayload: 8_000_000 })
const ptyWss = new WebSocketServer({ noServer: true, maxPayload: 1_000_000 })
httpServer.on('upgrade', (req, socket, head) => {
  if (!['/canvas', '/pty'].includes(req.url ?? '') || !HOSTS.has(req.headers.host ?? '') || !ORIGINS.has(req.headers.origin ?? '')) { socket.destroy(); return }
  if (req.url === '/pty') { ptyWss.handleUpgrade(req, socket, head, (ws) => claude.attach(ws)); return }
  wss.handleUpgrade(req, socket, head, (ws) => {
    if (canvas?.readyState === 1) canvas.close(4000, 'replaced by a newer canvas tab')
    canvas = ws
    console.log('[canvas] connected')
    const cur = store.current
    send(ws, sessionMsg())
    if (cur) send(ws, openMsg(cur))
    ws.on('message', (raw) => { let m; try { m = JSON.parse(String(raw)) } catch { return } onCanvasMessage(ws, m) })
    ws.on('close', () => { if (canvas === ws) { canvas = null; console.log('[canvas] disconnected') } })
  })
})

httpServer.listen(PORT, '127.0.0.1', () => console.log(`Interview Studio: ${URL_HINT}  (MCP ${URL_HINT}/mcp · data ${DATA} · claude in ${WORKSPACE})`))
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { claude.stop(); process.exit(0) })
