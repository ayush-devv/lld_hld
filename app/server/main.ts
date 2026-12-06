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

const here = path.dirname(new URL(import.meta.url).pathname) // dist/ when bundled
const PORT = Number(process.env.STUDIO_PORT || 4400)
const DATA = path.resolve(process.env.STUDIO_DATA || path.join(here, '../../course/diagrams'))
const WEB = path.join(here, 'web')
const ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]) // canvas WS: our own page only
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]) // DNS-rebinding guard
const CALL_TIMEOUT_MS = 20_000
const URL_HINT = `http://127.0.0.1:${PORT}`
const WORKSPACE = path.resolve(process.env.STUDIO_WORKSPACE || path.join(here, '../workspace'))
const claude = createClaude({ port: PORT, workspace: WORKSPACE, bin: process.env.CLAUDE_BIN, mcpUrl: `${URL_HINT}/mcp` })

const store = new Store(DATA)
if (!store.list().length) { store.putSpec(L1_MASTER); store.current = L1_MASTER.id } // first run: the L1 lesson

// ---------- canvas link (one tab; a newer tab replaces the older one) ----------
let canvas: WebSocket | null = null
const pending = new Map<string, (m: Record<string, unknown>) => void>()
const send = (ws: WebSocket, msg: unknown) => ws.send(JSON.stringify(msg))
const openMsg = (id: string) => ({ type: 'open', diagram: store.get(id), list: store.list() })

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
    if (cur) send(ws, openMsg(cur))
    ws.on('message', (raw) => { let m; try { m = JSON.parse(String(raw)) } catch { return } onCanvasMessage(ws, m) })
    ws.on('close', () => { if (canvas === ws) { canvas = null; console.log('[canvas] disconnected') } })
  })
})

httpServer.listen(PORT, '127.0.0.1', () => console.log(`Interview Studio: ${URL_HINT}  (MCP ${URL_HINT}/mcp · data ${DATA} · claude in ${WORKSPACE})`))
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { claude.stop(); process.exit(0) })
