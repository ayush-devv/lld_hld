// Spike (d): studio server. Claude Code connects over MCP (Streamable HTTP, stateless) and gets canvas tools.
// The canvas page (spikes/c-canvas) connects over a WebSocket; each tool call becomes a canvas action whose
// result (validation errors, overlap/crossing self-check, semantic graph) goes back to Claude.
// Usage: node studio-server.mjs   (MCP: http://127.0.0.1:4318/mcp · canvas WS: ws://127.0.0.1:4318/canvas)
import http from 'node:http'
import { randomUUID } from 'node:crypto'
import { WebSocketServer } from 'ws'
import { z } from 'zod'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'

const PORT = Number(process.env.STUDIO_MCP_PORT || 4318)
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`])
const ALLOWED_ORIGINS = /^http:\/\/(127\.0\.0\.1|localhost):\d+$/ // the local canvas app only
const CALL_TIMEOUT_MS = 20000

// ---------- canvas link (one browser tab) ----------
let canvas = null
const pending = new Map()
function canvasCall(type, payload = {}) {
  if (!canvas || canvas.readyState !== 1) {
    return Promise.reject(new Error('The canvas is not open. Ask the user to open the Interview Studio canvas (http://127.0.0.1:5318).'))
  }
  const id = randomUUID()
  canvas.send(JSON.stringify({ id, type, ...payload }))
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { pending.delete(id); reject(new Error(`canvas did not answer "${type}" within ${CALL_TIMEOUT_MS / 1000}s`)) }, CALL_TIMEOUT_MS)
    pending.set(id, (msg) => { clearTimeout(t); resolve(msg) })
  })
}

// ---------- MCP tools ----------
const ICON_TYPES = ['client', 'mobile', 'dns', 'cdn', 'lb', 'gateway', 'service', 'server', 'database', 'replica',
  'cache', 'queue', 'worker', 'blob', 'search', 'external']
const id = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'lowercase id: letters, digits, dashes')
const specSchema = z.object({
  id,
  title: z.string(),
  direction: z.enum(['RIGHT', 'DOWN']).optional(),
  steps: z.array(z.object({ n: z.number().int().positive(), title: z.string() })).min(1),
  groups: z.array(z.object({ id, label: z.string(), parent: id.optional() })),
  nodes: z.array(z.object({
    id, type: z.enum(ICON_TYPES), label: z.string(), tech: z.string().optional(), group: id.optional(),
    step: z.number().int().positive(), until: z.number().int().positive().optional(),
  })).min(1),
  edges: z.array(z.object({
    id, from: id, to: id, label: z.string().optional(), async: z.boolean().optional(),
    step: z.number().int().positive(), until: z.number().int().positive().optional(),
  })),
})

const text = (obj, isError = false) => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 1) }], isError })
const guarded = (fn) => async (args) => { try { return await fn(args) } catch (e) { return text(String(e.message || e), true) } }

function buildServer() {
  const server = new McpServer({ name: 'studio', version: '0.0.1' })
  server.registerTool('apply_diagram', {
    title: 'Draw or replace a diagram on the canvas',
    description: 'Send a semantic diagram spec (NO coordinates). The canvas validates it, lays it out with ELK, draws icon nodes, ' +
      'groups (frames) and routed edges, then checks overlaps and edge-through-node crossings. A spec with the same id replaces ' +
      'the previous one. On validation errors nothing is drawn and machine-readable errors come back: fix them and call again. ' +
      'Every node/edge has a step (first lesson step it appears) and optional until (step it disappears).',
    inputSchema: { spec: specSchema },
  }, guarded(async ({ spec }) => {
    const r = await canvasCall('apply_diagram', { spec })
    return r.ok ? text({ drawn: true, ...r.report }) : text({ drawn: false, errors: r.errors }, true)
  }))
  server.registerTool('get_canvas', {
    title: 'Read the canvas',
    description: 'Semantic graph of everything on the canvas, including shapes the USER drew (icon cards, arrows between them, ' +
      'text, freehand): nodes, frames, edges (from → to), the current step and the current selection. Use it before critiquing ' +
      "the user's drawing or answering a question about a node.",
    inputSchema: {},
  }, guarded(async () => text((await canvasCall('get_canvas')).graph)))
  server.registerTool('highlight', {
    title: 'Highlight nodes',
    description: 'Select and zoom to the given node/edge ids (ids from get_canvas) so the user sees what you are talking about.',
    inputSchema: { ids: z.array(z.string()).min(1) },
  }, guarded(async ({ ids }) => { const r = await canvasCall('highlight', { ids }); return text(r, !r.ok) }))
  server.registerTool('reveal_step', {
    title: 'Reveal a lesson step',
    description: 'Show the diagram as it is at step n (elements with step <= n). Nothing moves; elements only appear/disappear.',
    inputSchema: { n: z.number().int().positive() },
  }, guarded(async ({ n }) => { const r = await canvasCall('reveal_step', { n }); return text(r, !r.ok) }))
  return server
}

// ---------- HTTP (MCP) + WebSocket (canvas) ----------
const httpServer = http.createServer(async (req, res) => {
  if (!ALLOWED_HOSTS.has(req.headers.host ?? '')) { res.writeHead(403).end('bad host'); return } // DNS-rebinding guard
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ canvas: !!canvas && canvas.readyState === 1 })); return }
  if (req.url !== '/mcp') { res.writeHead(404).end(); return }
  if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }).end(); return } // stateless: no SSE stream / sessions
  let body = ''
  for await (const chunk of req) { body += chunk; if (body.length > 2_000_000) { res.writeHead(413).end(); return } }
  let json
  try { json = JSON.parse(body) } catch { res.writeHead(400).end('bad json'); return }
  const server = buildServer()
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => { transport.close(); server.close() })
  await server.connect(transport)
  await transport.handleRequest(req, res, json)
})

const wss = new WebSocketServer({ noServer: true })
httpServer.on('upgrade', (req, socket, head) => {
  const origin = req.headers.origin ?? ''
  if (req.url !== '/canvas' || !ALLOWED_HOSTS.has(req.headers.host ?? '') || !ALLOWED_ORIGINS.test(origin)) { socket.destroy(); return }
  wss.handleUpgrade(req, socket, head, (ws) => {
    if (canvas && canvas.readyState === 1) canvas.close(4000, 'replaced by a newer canvas tab')
    canvas = ws
    console.log(`[canvas] connected from ${origin}`)
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw) } catch { return }
      pending.get(m.id)?.(m); pending.delete(m.id)
    })
    ws.on('close', () => { if (canvas === ws) { canvas = null; console.log('[canvas] disconnected') } })
  })
})

httpServer.listen(PORT, '127.0.0.1', () => console.log(`studio MCP: http://127.0.0.1:${PORT}/mcp · canvas WS: ws://127.0.0.1:${PORT}/canvas`))
