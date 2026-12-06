// Spike (d) self-test without Claude: MCP client → studio server → canvas (headless Chrome) → back.
// Usage: node selftest.mjs   (starts studio server + canvas preview itself, cleans up after)
import { spawn } from 'node:child_process'
import path from 'node:path'
import http from 'node:http'
import WebSocket from 'ws'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { chromium } from '../c-canvas/node_modules/playwright-core/index.mjs'

const here = path.dirname(new URL(import.meta.url).pathname)
const CANVAS_DIR = path.join(here, '..', 'c-canvas')
const procs = []
// Own ports (defaults 4328/5328) so a running dev session on 4318/5318 is never touched.
const SP = Number(process.env.STUDIO_MCP_PORT || 4328), CP = Number(process.env.CANVAS_PORT || 5328)
const run = (cmd, args, cwd, env = {}) => {
  const p = spawn(cmd, args, { cwd, stdio: 'pipe', env: { ...process.env, ...env } }); procs.push(p)
  p.on('exit', (c) => { if (!done) { console.log(`FAIL ${path.basename(args[0] ?? cmd)} exited early (${c}) — port in use?`); process.exit(1) } })
  return p
}
let done = false
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const waitFor = async (url, opts) => { for (let i = 0; i < 300; i++) { try { const r = await fetch(url, opts); if (r.status < 500) return r } catch {} await sleep(100) } throw new Error(`timeout ${url}`) }
const results = []
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `  — ${detail}` : ''}`) }
process.on('exit', () => procs.forEach((p) => p.kill()))

run(process.execPath, [path.join(here, 'dist/studio-server.mjs')], here, { STUDIO_MCP_PORT: String(SP) })
run(path.join(CANVAS_DIR, 'node_modules/.bin/vite'), ['preview', '--port', String(CP), '--host', '127.0.0.1', '--strictPort', '--bypass-lock'], CANVAS_DIR)
await waitFor(`http://127.0.0.1:${SP}/health`)
await waitFor(`http://127.0.0.1:${CP}/`)

// Security guards
// fetch() drops a custom Host header (forbidden header), so use http.request to really send a forged one.
const badHost = await new Promise((res) => {
  const r = http.request({ host: '127.0.0.1', port: SP, path: '/mcp', method: 'POST', headers: { host: `evil.example:${SP}`, 'content-type': 'application/json' } }, (x) => res({ status: x.statusCode }))
  r.on('error', (e) => res({ status: String(e) })); r.end('{}')
})
check('MCP rejects foreign Host header (DNS rebinding)', badHost.status === 403, `status ${badHost.status}`)

const mcp = new Client({ name: 'selftest', version: '0' })
await mcp.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${SP}/mcp`)))
const tools = (await mcp.listTools()).tools.map((t) => t.name).sort()
check('tools listed', JSON.stringify(tools) === JSON.stringify(['apply_diagram', 'get_canvas', 'highlight', 'reveal_step']), tools.join(', '))

const noCanvas = await mcp.callTool({ name: 'get_canvas', arguments: {} })
check('clear error when no canvas is open', noCanvas.isError && /canvas is not open/.test(noCanvas.content[0].text))

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 })
await page.goto(`http://127.0.0.1:${CP}/?studio=${SP}`)
await page.waitForFunction(() => window.spikeReport, null, { timeout: 20000 })
await page.waitForFunction(() => document.querySelector('[data-testid=studio-link]')?.textContent?.includes('connected'), null, { timeout: 10000 })
check('canvas connects to studio server', true)

const evilWs = await page.evaluate((sp) => new Promise((res) => { const w = new WebSocket(`ws://localhost:${sp}/notcanvas`); w.onopen = () => res('open'); w.onerror = () => res('rejected') }), SP)
check('WS on wrong path rejected', evilWs === 'rejected')

const foreign = await new Promise((res) => {
  const w = new WebSocket(`ws://127.0.0.1:${SP}/canvas`, { headers: { origin: 'http://evil.example' } })
  w.on('open', () => { w.close(); res('open') }); w.on('error', () => res('rejected'))
})
check('canvas WS rejects foreign Origin (a random website cannot drive the canvas)', foreign === 'rejected')
const stillLinked = await page.textContent('[data-testid=studio-link]')
check('real canvas stays connected after the attempt', stillLinked.includes('connected'))

const g1 = JSON.parse((await mcp.callTool({ name: 'get_canvas', arguments: {} })).content[0].text)
check('get_canvas returns the L1 master graph', g1.diagram.id === 'L1-master' && g1.nodes.length === 14 && g1.edges.length === 19, `${g1.nodes.length} nodes, ${g1.edges.length} edges`)

// Bad spec: dangling edge + orphan. Must NOT draw; must return machine-readable errors.
const bad = { id: 'url-shortener', title: 'URL shortener', steps: [{ n: 1, title: 'Core' }], groups: [],
  nodes: [{ id: 'client', type: 'client', label: 'Client', step: 1 }, { id: 'api', type: 'service', label: 'API', step: 1 }],
  edges: [{ id: 'e1', from: 'client', to: 'apii', step: 1 }] }
const badRes = await mcp.callTool({ name: 'apply_diagram', arguments: { spec: bad } })
const badBody = JSON.parse(badRes.content[0].text)
check('bad spec rejected with fixable errors', badRes.isError && badBody.drawn === false && badBody.errors.some((e) => e.code === 'dangling_edge'), badBody.errors?.map((e) => e.code).join(', '))
const stillL1 = await page.evaluate(() => window.editor.getCurrentPageShapes().some((s) => s.meta.specId === 'L1-master'))
check('canvas unchanged after bad spec', stillL1)

// Good spec: URL shortener (what Claude would send). Replaces the lesson diagram.
const good = { id: 'url-shortener', title: 'URL shortener', direction: 'RIGHT',
  steps: [{ n: 1, title: 'Write path' }, { n: 2, title: 'Read path + cache' }, { n: 3, title: 'Analytics (async)' }],
  groups: [{ id: 'svc', label: 'Service tier' }, { id: 'data', label: 'Data tier' }],
  nodes: [
    { id: 'client', type: 'client', label: 'Client', step: 1 },
    { id: 'lb', type: 'lb', label: 'Load balancer', step: 1 },
    { id: 'write', type: 'service', label: 'Shorten API', tech: 'POST /urls', group: 'svc', step: 1 },
    { id: 'ids', type: 'service', label: 'ID generator', tech: 'base62 · ranges', group: 'svc', step: 1 },
    { id: 'db', type: 'database', label: 'URL store', tech: 'KV · short → long', group: 'data', step: 1 },
    { id: 'read', type: 'service', label: 'Redirect API', tech: 'GET /{code} → 301/302', group: 'svc', step: 2 },
    { id: 'cache', type: 'cache', label: 'Cache', tech: 'hot codes', group: 'data', step: 2 },
    { id: 'q', type: 'queue', label: 'Click events', tech: 'Kafka', step: 3 },
    { id: 'agg', type: 'worker', label: 'Aggregator', step: 3 },
  ],
  edges: [
    { id: 'e-c-lb', from: 'client', to: 'lb', label: 'HTTPS', step: 1 },
    { id: 'e-lb-w', from: 'lb', to: 'write', step: 1 },
    { id: 'e-w-ids', from: 'write', to: 'ids', label: 'next id', step: 1 },
    { id: 'e-w-db', from: 'write', to: 'db', label: 'put', step: 1 },
    { id: 'e-lb-r', from: 'lb', to: 'read', step: 2 },
    { id: 'e-r-cache', from: 'read', to: 'cache', label: 'get', step: 2 },
    { id: 'e-r-db', from: 'read', to: 'db', label: 'miss', step: 2 },
    { id: 'e-r-q', from: 'read', to: 'q', label: 'click', async: true, step: 3 },
    { id: 'e-q-agg', from: 'q', to: 'agg', async: true, step: 3 },
  ] }
const goodRes = await mcp.callTool({ name: 'apply_diagram', arguments: { spec: good } })
const goodBody = JSON.parse(goodRes.content[0].text)
check('good spec drawn', !goodRes.isError && goodBody.drawn === true, `ELK ${goodBody.elkMs} ms, overlaps ${goodBody.overlaps?.length}, crossing steps ${Object.keys(goodBody.crossingsByStep ?? {}).length}`)
const onCanvas = await page.evaluate(() => {
  const s = window.editor.getCurrentPageShapes()
  return { url: s.filter((x) => x.meta.specId === 'url-shortener').length, l1: s.filter((x) => x.meta.specId === 'L1-master').length }
})
check('canvas updated live (old diagram replaced)', onCanvas.url === 9 + 9 + 2 && onCanvas.l1 === 0, JSON.stringify(onCanvas))
const panel = await page.textContent('body')
check('step panel follows the new diagram', panel.includes('URL shortener') && panel.includes('step 3/3') && panel.includes('9 nodes · 9 edges'))
await page.screenshot({ path: path.join(here, 'shots', 'url-shortener-from-mcp.png') })

// User draws something; get_canvas must see it (Claude can critique the user's drawing).
await page.click('[data-icon=cache]')
const g2 = JSON.parse((await mcp.callTool({ name: 'get_canvas', arguments: {} })).content[0].text)
const userNode = g2.nodes.find((n) => n.source === 'user')
check('get_canvas sees user-drawn shapes', !!userNode && g2.nodes.length === 10, userNode ? `${userNode.kind} "${userNode.label}"` : 'none')
check('get_canvas reports selection', g2.selection.length === 1 && g2.selection[0] === userNode?.id)

const hl = JSON.parse((await mcp.callTool({ name: 'highlight', arguments: { ids: ['cache', 'nope'] } })).content[0].text)
const selected = await page.evaluate(() => window.editor.getSelectedShapes().map((s) => s.meta.elementId))
check('highlight selects by id, reports missing', hl.ok && selected.join() === 'cache' && hl.missing.join() === 'nope')

const rs = JSON.parse((await mcp.callTool({ name: 'reveal_step', arguments: { n: 1 } })).content[0].text)
const visible = await page.evaluate(() => window.editor.getCurrentPageShapes().filter((s) => s.meta.specId === 'url-shortener' && s.type === 'icon-node' && !window.editor.isShapeHidden(s)).length)
check('reveal_step(1) shows only step-1 nodes', rs.ok && visible === 5, `${visible} visible, "${rs.title}"`)
await page.screenshot({ path: path.join(here, 'shots', 'url-shortener-step1.png') })

done = true
await mcp.close(); await browser.close()
const failed = results.filter((r) => !r).length
console.log(failed ? `${failed} FAILED` : `ALL ${results.length} PASS`)
process.exit(failed ? 1 : 0)
