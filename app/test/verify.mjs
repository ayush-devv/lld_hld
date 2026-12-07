// P1 verifier: real server (built), real canvas in headless Chrome, real MCP client, throwaway data folder.
// Exit test (PLAN §10 P1) + persistence + stability + MCP. Usage: npm run build && node test/verify.mjs
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'
import { chromium } from 'playwright-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const here = path.dirname(new URL(import.meta.url).pathname)
const APP = path.join(here, '..')
const PORT = Number(process.env.STUDIO_PORT || 4410) // never the user's 4400
const BASE = `http://127.0.0.1:${PORT}`
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-verify-'))
const DATA = path.join(TMP, 'diagrams') // progress goes to TMP/progress; problems are the real course/problems (read-only)
const PROGRESS = path.join(TMP, 'progress')
const SHOTS = path.join(here, 'shots')
fs.mkdirSync(SHOTS, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `  — ${detail}` : ''}`); if (!ok) failures.push(name) }

// ---------- server lifecycle ----------
let srv = null
const serverProblems = [] // server-side save errors: must stay empty
async function startServer() {
  srv = spawn(process.execPath, [path.join(APP, 'dist/server.mjs')], { env: { ...process.env, STUDIO_PORT: String(PORT), STUDIO_DATA: DATA, STUDIO_PROBLEMS: path.join(APP, '../course/problems'), CLAUDE_BIN: path.join(here, 'fake-claude.mjs') }, stdio: ['ignore', 'pipe', 'pipe'] })
  let early = null
  srv.on('exit', (c) => { early = c })
  srv.stderr.on('data', (d) => process.stdout.write(`[server!] ${d}`))
  srv.stdout.on('data', (d) => { for (const l of String(d).split('\n')) if (/save failed|rejected malformed/.test(l)) serverProblems.push(l) })
  for (let i = 0; i < 300; i++) {
    if (early !== null) throw new Error(`server exited (${early}) — port ${PORT} in use?`)
    try { if ((await fetch(`${BASE}/health`)).ok) return } catch {}
    await sleep(100)
  }
  throw new Error('server did not come up')
}
const stopServer = () => new Promise((r) => { srv.once('exit', r); srv.kill() })
process.on('exit', () => { srv?.kill(); fs.rmSync(TMP, { recursive: true, force: true }) })

await startServer()
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let page
const errors = []
async function openPage() {
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 })
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto(BASE)
  await page.waitForFunction(() => window.studioReady, null, { timeout: 30000 })
  await sleep(300)
}
const waitSaved = () => sleep(1200) // canvas saves 400 ms after the last change
const readCanvasFile = (id) => JSON.parse(fs.readFileSync(path.join(DATA, id, 'canvas.json'), 'utf8'))
await openPage()

// ---------- helpers that run in the page ----------
const boxes = () => page.evaluate(() => {
  const ed = window.editor, out = {}
  for (const s of ed.getCurrentPageShapes()) {
    if (s.type !== 'icon-node' && s.type !== 'frame') continue
    const b = ed.getShapePageBounds(s.id)
    out[s.meta.elementId ?? s.id] = [Math.round(b.x), Math.round(b.y), Math.round(b.w), Math.round(b.h)]
  }
  return out
})
const crossings = () => page.evaluate(() => {
  const ed = window.editor
  const shown = ed.getCurrentPageShapes().filter((s) => !ed.isShapeHidden(s))
  const cards = shown.filter((s) => s.type === 'icon-node').map((s) => ({ s, b: ed.getShapePageBounds(s.id) }))
  const out = []
  for (const a of shown.filter((s) => s.type === 'spec-edge')) {
    const pts = a.props.points, ends = new Set([a.props.fromId, a.props.toId])
    for (const { s, b } of cards) {
      if (ends.has(s.id)) continue
      const x0 = b.x + 3, x1 = b.x + b.w - 3, y0 = b.y + 3, y1 = b.y + b.h - 3
      for (let i = 0; i < pts.length - 1; i++) {
        const p = pts[i], q = pts[i + 1]
        if (Math.max(p.x, q.x) > x0 && Math.min(p.x, q.x) < x1 && Math.max(p.y, q.y) > y0 && Math.min(p.y, q.y) < y1) { out.push(`${a.meta.elementId} crosses ${s.meta.elementId ?? 'user card'}`); break }
      }
    }
  }
  return out
})
// Frames must contain the given members (new ones). Members the USER dragged half out stay where the user put them.
const framesContainChildren = (only) => page.evaluate((only) => {
  const ed = window.editor, bad = []
  for (const f of ed.getCurrentPageShapes().filter((s) => s.type === 'frame')) {
    const fb = ed.getShapePageBounds(f.id)
    for (const k of ed.getSortedChildIdsForParent(f.id)) {
      if (!only.includes(ed.getShape(k).meta.elementId)) continue
      const b = ed.getShapePageBounds(k)
      if (b.x < fb.x - 0.5 || b.y < fb.y - 0.5 || b.maxX > fb.maxX + 0.5 || b.maxY > fb.maxY + 0.5) bad.push(`${f.meta.elementId} ⊅ ${ed.getShape(k).meta.elementId}`)
    }
  }
  return bad
}, only)
const overlapsAll = () => page.evaluate(() => {
  const ed = window.editor, c = ed.getCurrentPageShapes().filter((s) => s.type === 'icon-node').map((s) => ({ id: s.meta.elementId ?? 'user', b: ed.getShapePageBounds(s.id) }))
  const out = []
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) { const a = c[i].b, b = c[j].b; if (a.x < b.maxX && b.x < a.maxX && a.y < b.maxY && b.y < a.maxY) out.push(`${c[i].id}/${c[j].id}`) }
  return out
})
const sameBoxes = (a, b, keys) => keys.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]))

// ================= A. Exit test: aligned, nothing moves between steps =================
console.log('\n# A. layout')
const maxStep = await page.evaluate(() => Number(document.querySelector('[data-testid=step]').max))
let base = null, moved = [], cross = []
for (let n = 1; n <= maxStep; n++) {
  await page.locator('[data-testid=step]').fill(String(n)); await sleep(250)
  const bx = await boxes(); base ??= bx
  moved.push(...sameBoxes(base, bx, Object.keys(bx)).map((k) => `step ${n}: ${k}`))
  cross.push(...(await crossings()).map((c) => `step ${n}: ${c}`))
  await page.screenshot({ path: path.join(SHOTS, `step-${n}.png`) })
}
check('L1 renders at every step with no edge through a card', !cross.length, cross.join('; '))
check('nothing moves between steps', !moved.length, moved.join('; '))
check('no overlapping cards', !(await overlapsAll()).length)
const overlay = await page.evaluate(() => {
  const ed = window.editor
  const r = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } }
  const hit = (a, b) => a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  const covers = []
  for (const s of ed.getCurrentPageShapes().filter((x) => (x.type === 'icon-node' || x.type === 'frame') && !ed.isShapeHidden(x))) {
    const b = ed.getShapePageBounds(s.id), tl = ed.pageToScreen({ x: b.x, y: b.y }), br = ed.pageToScreen({ x: b.maxX, y: b.maxY })
    const box = { x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y }
    for (const sel of ['[data-testid=palette]', '[data-testid=step-panel]', '.tlui-style-panel']) if (hit(box, r(sel))) covers.push(`${sel} covers ${s.meta.elementId}`)
  }
  return covers
})
check('palette, step panel and style panel cover nothing after fit', !overlay.length, overlay.join('; '))

// Drags: one card, then a whole frame; edges stay attached and clear of cards.
const drag = (id, dx, dy) => page.evaluate(([id, dx, dy]) => {
  const ed = window.editor, t = ed.getCurrentPageShapes().find((s) => s.meta.elementId === id)
  ed.updateShape({ id: t.id, type: t.type, x: t.x + dx, y: t.y + dy })
  const on = (p, b) => (Math.abs(p.x - b.x) < 1.5 || Math.abs(p.x - b.maxX) < 1.5 || Math.abs(p.y - b.y) < 1.5 || Math.abs(p.y - b.maxY) < 1.5) && p.x >= b.x - 1 && p.x <= b.maxX + 1 && p.y >= b.y - 1 && p.y <= b.maxY + 1
  return ed.getCurrentPageShapes().filter((s) => s.type === 'spec-edge').filter((e) => !on(e.props.points[0], ed.getShapePageBounds(e.props.fromId)) || !on(e.props.points.at(-1), ed.getShapePageBounds(e.props.toId))).map((e) => e.meta.elementId)
}, [id, dx, dy])
for (const [id, dx, dy] of [['app2', 60, 40], ['data', 80, 60]]) {
  const detached = await drag(id, dx, dy), c = await crossings()
  check(`drag ${id}: edges attached and clear of cards`, !detached.length && !c.length, [...detached, ...c].join('; '))
}

// ================= B. Persistence: the server owns the state =================
console.log('\n# B. persistence')
await page.locator('[data-testid=step]').fill(String(maxStep))
await page.click('[data-icon=database]') // the user's own card
await page.evaluate(() => { const ed = window.editor, s = ed.getSelectedShapes()[0]; ed.updateShape({ id: s.id, type: s.type, x: s.x + 900, y: s.y + 700 }) })
await page.locator('[data-testid=step]').fill('3'); await waitSaved()
const before = await boxes()
const file = readCanvasFile('L1-master')
const userRecs = Object.values(file.document.store).filter((r) => r.typeName === 'shape' && r.type === 'icon-node' && !r.meta?.specId)
check('canvas.json on disk has the user card, the dragged nodes and the step', userRecs.length === 1 && file.step === 3, `user cards ${userRecs.length}, step ${file.step}`)
await page.reload(); await page.waitForFunction(() => window.studioReady, null, { timeout: 30000 }); await sleep(300)
let after = await boxes()
check('reload: everything exactly where it was', !sameBoxes(before, after, Object.keys(before)).length && Object.keys(after).length === Object.keys(before).length, sameBoxes(before, after, Object.keys(before)).join(', '))
check('reload: step restored', (await page.inputValue('[data-testid=step]')) === '3')
await page.close(); await stopServer(); await startServer(); await openPage()
after = await boxes()
check('server restart: everything exactly where it was', !sameBoxes(before, after, Object.keys(before)).length, sameBoxes(before, after, Object.keys(before)).join(', '))
await page.locator('[data-testid=step]').fill(String(maxStep)); await waitSaved()

// ================= C. MCP tools =================
console.log('\n# C. MCP')
const badHost = await new Promise((res) => { const r = http.request({ host: '127.0.0.1', port: PORT, path: '/mcp', method: 'POST', headers: { host: `evil.example:${PORT}`, 'content-type': 'application/json' } }, (x) => res(x.statusCode)); r.on('error', (e) => res(String(e))); r.end('{}') })
check('MCP rejects a foreign Host header (DNS rebinding)', badHost === 403, `status ${badHost}`)
const wsTry = (url, origin) => new Promise((res) => { const w = new WebSocket(url, { headers: { origin } }); w.on('open', () => { w.close(); res('open') }); w.on('error', () => res('rejected')) })
check('canvas WS rejects other origins, even other local ports', (await wsTry(`ws://127.0.0.1:${PORT}/canvas`, 'http://127.0.0.1:5318')) === 'rejected' && (await wsTry(`ws://127.0.0.1:${PORT}/canvas`, 'http://evil.example')) === 'rejected')
check('canvas WS rejects a wrong path', (await wsTry(`ws://127.0.0.1:${PORT}/x`, BASE)) === 'rejected')
check('the real canvas is still linked', (await page.textContent('[data-testid=studio-link]')).includes('connected'))

const mcp = new Client({ name: 'verify', version: '0' })
await mcp.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`)))
const call = async (name, args = {}) => { const r = await mcp.callTool({ name, arguments: args }); let body; try { body = JSON.parse(r.content[0].text) } catch { body = r.content[0].text } return { isError: !!r.isError, body } }
const tools = (await mcp.listTools()).tools.map((t) => t.name).sort()
check('13 tools (canvas 6 + course 7)', JSON.stringify(tools) === JSON.stringify(['apply_diagram', 'get_canvas', 'get_problem', 'get_progress', 'highlight', 'list_diagrams', 'list_problems', 'log_event', 'log_hint', 'open_diagram', 'reveal_step', 'set_stage', 'start_session']), tools.join(', '))

const g = (await call('get_canvas')).body
check('get_canvas: L1 graph + the user card', g.diagram.id === 'L1-master' && g.nodes.filter((n) => n.source === 'tutor').length === 14 && g.nodes.filter((n) => n.source === 'user').length === 1, `${g.nodes.length} nodes`)

const L1 = JSON.parse(fs.readFileSync(path.join(DATA, 'L1-master', 'spec.json'), 'utf8'))
const bad = await call('apply_diagram', { spec: { ...L1, edges: [...L1.edges, { id: 'x', from: 'app1', to: 'nope', step: 1 }] } })
check('bad spec: fixable errors, nothing changes', bad.isError && bad.body.errors?.some((e) => e.code === 'dangling_edge') && !sameBoxes(after, await boxes(), Object.keys(after)).length)

// Stability: Claude adds a node to the existing lesson. Nothing that exists may move — including the user's dragged nodes and card.
const pre = await boxes()
const plus = { ...L1, nodes: [...L1.nodes, { id: 'search', type: 'search', label: 'Search index', tech: 'OpenSearch', group: 'data', step: 5 }],
  edges: [...L1.edges, { id: 'e-app1-search', from: 'app1', to: 'search', label: 'query', step: 5 }] }
const up = await call('apply_diagram', { spec: plus })
const post = await boxes()
const movedByUpdate = sameBoxes(pre, post, Object.keys(pre).filter((k) => !['data', 'region'].includes(k)))
check('update: existing nodes (and the user card) do not move', !up.isError && up.body.mode === 'update' && !movedByUpdate.length, movedByUpdate.join(', ') || `created ${up.body.created}`)
check('update: new node placed with no overlap and no edge through a card', !!post.search && !(await overlapsAll()).length && !(await crossings()).length, (await crossings()).join('; '))
const inFrame = await page.evaluate(() => { const ed = window.editor, s = ed.getCurrentPageShapes().find((x) => x.meta.elementId === 'search'); return ed.getShape(s.parentId)?.meta.elementId })
check('update: the new node sits inside its group frame, fully', inFrame === 'data' && !(await framesContainChildren(['search'])).length, `parent ${inFrame} ${(await framesContainChildren(['search'])).join('; ')}`)
await page.screenshot({ path: path.join(SHOTS, 'update-added-search.png') })
const back = await call('apply_diagram', { spec: L1 })
const post2 = await boxes()
check('update: removing it again leaves everything else in place', !back.isError && back.body.removed?.includes('search') && !post2.search && !sameBoxes(pre, post2, Object.keys(pre).filter((k) => !['data', 'region'].includes(k))).length)

// A lesson grows a new tier: a NEW group with two new nodes, and an existing node moved into another group.
const pre3 = await boxes()
const grow = { ...L1,
  groups: [...L1.groups, { id: 'async', label: 'Async processing' }],
  nodes: [...L1.nodes.map((n) => (n.id === 'dns' ? { ...n, group: 'clients' } : n)), { id: 'q2', type: 'queue', label: 'Jobs', tech: 'SQS', group: 'async', step: 5 }, { id: 'wk', type: 'worker', label: 'Worker', group: 'async', step: 5 }],
  edges: [...L1.edges, { id: 'e-app1-q2', from: 'app1', to: 'q2', label: 'enqueue', async: true, step: 5 }, { id: 'e-q2-wk', from: 'q2', to: 'wk', async: true, step: 5 }] }
const gr = await call('apply_diagram', { spec: grow })
const post3 = await boxes()
const nodeKeys = Object.keys(pre3).filter((k) => !['clients', 'region', 'app', 'data'].includes(k))
const nonMemberCovered = await page.evaluate(() => {
  const ed = window.editor, f = ed.getCurrentPageShapes().find((s) => s.meta.elementId === 'async'); if (!f) return ['no async frame']
  const fb = ed.getShapePageBounds(f.id), kids = new Set(ed.getSortedChildIdsForParent(f.id))
  return ed.getCurrentPageShapes().filter((s) => s.type === 'icon-node' && !kids.has(s.id)).filter((s) => { const b = ed.getShapePageBounds(s.id); return b.x < fb.maxX && fb.x < b.maxX && b.y < fb.maxY && fb.y < b.maxY }).map((s) => s.meta.elementId ?? 'user card')
})
const dnsParent = await page.evaluate(() => { const ed = window.editor, s = ed.getCurrentPageShapes().find((x) => x.meta.elementId === 'dns'); return ed.getShape(s.parentId)?.meta.elementId })
check('new group: no existing node moves (dns moved into Clients keeps its spot)', !gr.isError && !sameBoxes(pre3, post3, nodeKeys).length && dnsParent === 'clients', sameBoxes(pre3, post3, nodeKeys).join(', ') || `dns in ${dnsParent}`)
check('new group: its frame holds both new nodes and covers no other card', !(await framesContainChildren(['q2', 'wk'])).length && !nonMemberCovered.length, [...(await framesContainChildren(['q2', 'wk'])), ...nonMemberCovered].join('; '))
check('new group: no overlaps, no edge through a card', !(await overlapsAll()).length && !(await crossings()).length, [...(await overlapsAll()), ...(await crossings())].join('; '))
await page.screenshot({ path: path.join(SHOTS, 'update-new-group.png') })
await call('apply_diagram', { spec: L1 })
const l1BeforeSwitch = await boxes() // frames stay grown after the revert (grow-only); this is the state to come back to

// A second diagram, switching, highlight, reveal.
const url = { id: 'url-shortener', title: 'URL shortener', steps: [{ n: 1, title: 'Write path' }, { n: 2, title: 'Read path' }], groups: [],
  nodes: [{ id: 'client', type: 'client', label: 'Client', step: 1 }, { id: 'api', type: 'service', label: 'API', step: 1 }, { id: 'db', type: 'database', label: 'URL store', step: 1 }, { id: 'cache', type: 'cache', label: 'Cache', step: 2 }],
  edges: [{ id: 'e1', from: 'client', to: 'api', step: 1 }, { id: 'e2', from: 'api', to: 'db', label: 'put', step: 1 }, { id: 'e3', from: 'api', to: 'cache', label: 'get', step: 2 }] }
const u = await call('apply_diagram', { spec: url })
check('new diagram id: created and opened', !u.isError && u.body.mode === 'fresh' && (await page.textContent('[data-testid=step-panel]')).includes('URL shortener'))
await waitSaved()
check('new diagram id: its canvas.json is saved right away', fs.existsSync(path.join(DATA, 'url-shortener', 'canvas.json')))
const list = (await call('list_diagrams')).body
check('list_diagrams: both, current = url-shortener', list.diagrams.length === 2 && list.current === 'url-shortener')
await waitSaved()
const o = await call('open_diagram', { id: 'L1-master' }); await page.waitForFunction(() => document.querySelector('[data-testid=step-panel]')?.textContent?.includes('HLD Basic'), null, { timeout: 15000 }); await sleep(400)
check('open_diagram: L1 comes back exactly, user card included', !o.isError && !sameBoxes(l1BeforeSwitch, await boxes(), Object.keys(l1BeforeSwitch)).length, sameBoxes(l1BeforeSwitch, await boxes(), Object.keys(l1BeforeSwitch)).join(', '))
const hl = (await call('highlight', { ids: ['cache', 'nope'] })).body
check('highlight selects by id and reports missing', hl.ok && hl.missing.join() === 'nope' && (await page.evaluate(() => window.editor.getSelectedShapes().map((s) => s.meta.elementId).join())) === 'cache')
const rs = (await call('reveal_step', { n: 1 })).body
const visible = await page.evaluate(() => window.editor.getCurrentPageShapes().filter((s) => s.type === 'icon-node' && s.meta.specId && !window.editor.isShapeHidden(s)).length)
check('reveal_step(1)', rs.ok && visible > 0 && visible < 14, `${visible} visible`)
await page.locator('[data-testid=step]').fill(String(maxStep))
await page.selectOption('[data-testid=diagram-picker]', 'url-shortener')
await page.waitForFunction(() => document.querySelector('[data-testid=step-panel]')?.textContent?.includes('URL shortener'), null, { timeout: 15000 })
check('diagram picker switches diagrams', true)

// Canvas closed: the spec is stored and drawn when the canvas opens.
await page.close(); await sleep(300)
const chat = { id: 'chat', title: 'Chat app', steps: [{ n: 1, title: 'Core' }], groups: [{ id: 'svc', label: 'Services' }],
  nodes: [{ id: 'mob', type: 'mobile', label: 'Mobile', step: 1 }, { id: 'ws', type: 'gateway', label: 'WS gateway', group: 'svc', step: 1 }, { id: 'msg', type: 'service', label: 'Message svc', group: 'svc', step: 1 }, { id: 'q', type: 'queue', label: 'Fan-out', step: 1 }, { id: 'store', type: 'database', label: 'Messages', tech: 'Cassandra', step: 1 }],
  edges: [{ id: 'a', from: 'mob', to: 'ws', label: 'WebSocket', step: 1 }, { id: 'b', from: 'ws', to: 'msg', step: 1 }, { id: 'c', from: 'msg', to: 'q', async: true, step: 1 }, { id: 'd', from: 'msg', to: 'store', label: 'write', step: 1 }] }
const st = await call('apply_diagram', { spec: chat })
check('canvas closed: spec stored, not drawn yet', !st.isError && st.body.stored === true && st.body.drawn === false)
check('canvas closed: get_canvas says the canvas is not open', /canvas is not open/.test((await call('get_canvas')).body))
await openPage()
check('opening the canvas draws the stored diagram', (await page.textContent('[data-testid=step-panel]')).includes('Chat app') && !(await overlapsAll()).length && !(await crossings()).length)
await page.screenshot({ path: path.join(SHOTS, 'chat-drawn-on-open.png') })

// ================= D. The user's own drawing: native arrows bind and follow =================
console.log('\n# D. user drawing')
const userDraw = await page.evaluate(() => {
  const ed = window.editor
  const ids = ['shape:ua', 'shape:ub']
  ed.createShape({ id: ids[0], type: 'icon-node', x: 1500, y: 0, props: { w: 132, h: 104, kind: 'cache', label: 'Mine', tech: '' } })
  ed.createShape({ id: ids[1], type: 'icon-node', x: 1800, y: 0, props: { w: 132, h: 104, kind: 'worker', label: 'Mine 2', tech: '' } })
  const arrow = 'shape:user-arrow'
  ed.createShape({ id: arrow, type: 'arrow', x: 0, y: 0, props: { start: { x: 1500, y: 0 }, end: { x: 1800, y: 0 } } })
  for (const [terminal, to] of [['start', ids[0]], ['end', ids[1]]]) ed.createBinding({ type: 'arrow', fromId: arrow, toId: to, props: { terminal, normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: 'none' } })
  const b0 = JSON.stringify(ed.getShapePageBounds(arrow))
  ed.updateShape({ id: ids[1], type: 'icon-node', x: 1900, y: 150 })
  return { bindings: ed.getBindingsFromShape(arrow, 'arrow').length, followed: b0 !== JSON.stringify(ed.getShapePageBounds(arrow)) }
})
check('user arrow binds to user cards and follows a drag', userDraw.bindings === 2 && userDraw.followed)
const g2 = (await call('get_canvas')).body
check('get_canvas sees the user arrow between the user cards', g2.edges.some((e) => e.source === 'user' && e.from && e.to))

// ================= E. One screen: the Claude panel next to the canvas (fake claude, same plumbing) =================
console.log('\n# E. Claude panel')
const termText = () => page.evaluate(() => { const b = window.claudeTerm?.buffer.active; if (!b) return ''; let s = ''; for (let i = 0; i < b.length; i++) { const l = b.getLine(i); s += (l.isWrapped || !i ? '' : '\n') + l.translateToString(true) } return s + '\n' }) // wrapped rows joined
const waitTerm = async (re, ms = 15000) => { for (let t = 0; t < ms; t += 200) { const s = await termText(); if (re.test(s)) return s; await sleep(200) } return await termText() }
const pill = () => page.getAttribute('[data-testid=claude-state]', 'data-state')
const layout = await page.evaluate(() => { const r = (s) => document.querySelector(s)?.getBoundingClientRect(); const c = r('[data-testid=canvas-pane]'), p = r('[data-testid=claude-panel]'); return c && p && { canvasRight: c.right, panelLeft: p.left, panelW: p.width } })
check('one screen: canvas left, Claude panel right', !!layout && layout.panelLeft >= layout.canvasRight && layout.panelW >= 340, JSON.stringify(layout))
const banner = await waitTerm(/FAKE CLAUDE/)
check('claude starts in the panel with studio tools via --mcp-config (strict) and pre-allowed', /strict=true tools=13 allow=mcp__studio__\*/.test(banner), banner.split('\n').find((l) => l.includes('FAKE')) ?? 'no banner')
for (let t = 0; t < 50 && (await pill()) !== 'idle'; t++) await sleep(200)
check('SessionStart hook (hook.sh + token) → ready', (await pill()) === 'idle', await pill())

await page.evaluate(() => { const ed = window.editor; ed.select(ed.getCurrentPageShapes().find((s) => s.meta.elementId === 'mob').id) })
await sleep(300)
const chip = await page.locator('[data-testid=ask-chip]').first().textContent()
check('Ask chips name the selected node', chip === 'Explain Mobile in this design', chip)
await page.locator('[data-testid=ask-chip]').first().click()
await waitTerm(/PROMPT: Explain Mobile/)
await page.fill('[data-testid=ask-input]', 'second question'); await page.press('[data-testid=ask-input]', 'Enter')
await sleep(300)
const busyPill = await page.textContent('[data-testid=claude-state]')
check('an Ask while Claude is busy is queued, not typed in', (await pill()) === 'busy' && /1 queued/.test(busyPill), busyPill)
const t2 = await waitTerm(/PROMPT: second question/, 20000)
const ctxLine = t2.split('\n').find((l) => l.startsWith('CONTEXT:')) ?? ''
check('every prompt carries the canvas context (diagram, step, selection)', /diagram "Chat app" \(id chat\) · step 1\/1 "Core" · selected: mob "Mobile" \(mobile\)/.test(ctxLine), ctxLine)
const iAns = t2.indexOf('ANSWER: done (29'), iSecond = t2.indexOf('PROMPT: second question')
check('the queued Ask goes in only after Claude finished (Stop + quiet)', iAns >= 0 && iSecond > iAns && !t2.includes('[ignored: busy]'), `answer@${iAns} second@${iSecond}`)
await waitTerm(/ANSWER: done \(15/, 20000)

await page.click('[data-testid=claude-term]'); await sleep(150)
const toolBefore = await page.evaluate(() => window.editor.getCurrentToolId())
await page.keyboard.type('ar'); await sleep(400)
const toolAfter = await page.evaluate(() => window.editor.getCurrentToolId())
check('typing in the terminal reaches Claude, not tldraw shortcuts', toolBefore === toolAfter && /> ar\s*$/m.test(await termText()), `tool ${toolBefore}→${toolAfter}`)
await page.screenshot({ path: path.join(SHOTS, 'one-screen.png') })

const postStatus = (p, headers = {}) => fetch(`${BASE}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' }).then((r) => r.status)
check('hooks need the token', (await postStatus('/hook/Stop')) === 403 && (await postStatus('/hook/Stop', { 'x-studio-token': 'nope' })) === 403)
check('foreign-origin POSTs to /mcp and /hook are refused', (await postStatus('/mcp', { origin: 'http://evil.example' })) === 403 && (await postStatus('/hook/Stop', { origin: 'http://evil.example' })) === 403)
check('terminal WS rejects other origins', (await wsTry(`ws://127.0.0.1:${PORT}/pty`, 'http://127.0.0.1:5318')) === 'rejected' && (await wsTry(`ws://127.0.0.1:${PORT}/pty`, 'http://evil.example')) === 'rejected')

const canvasW = async () => page.evaluate(() => document.querySelector('[data-testid=canvas-pane]').getBoundingClientRect().width)
const w0 = await canvasW()
await page.click('[data-testid=claude-panel] button[title="Hide the Claude panel"]'); await sleep(300)
const w1 = await canvasW()
await page.click('[data-testid=claude-open]'); await sleep(500)
const replay = await waitTerm(/ANSWER: done \(15/, 5000)
check('panel hides (canvas goes full width) and comes back with its history', w1 > w0 + 300 && (await canvasW()) === w0 && /PROMPT: second question/.test(replay), `${w0} → ${w1} → ${await canvasW()}`)

// ================= F. Course: problems, modes, guardrails enforced in code =================
console.log('\n# F. course')
const lp = (await call('list_problems')).body
check('list_problems: the URL shortener loads (schema-valid key, lesson, diagrams)', lp.problems.some((x) => x.id === 'url-shortener') && lp.session.mode === 'free', JSON.stringify(lp.problems.map((x) => x.id)))
// Learn, started from the UI like a user would.
await page.click('[data-testid=mode-learn]'); await page.selectOption('[data-testid=problem-picker]', 'url-shortener'); await page.click('[data-testid=session-start]')
await page.waitForFunction(() => document.querySelector('[data-testid=step-panel]')?.textContent?.includes('URL shortener (lesson)'), null, { timeout: 15000 })
const tl = await waitTerm(/PROMPT: Start the lesson: Design a URL shortener\./, 20000)
const ctxL = tl.split('\n').filter((l) => l.startsWith('CONTEXT:')).at(-1) ?? ''
check('Start (Learn) opens the lesson diagram and tells Claude, with the session in the context', /mode learn · problem url-shortener/.test(ctxL) && /diagram "URL shortener \(lesson\)"/.test(ctxL), ctxL.slice(0, 200))
check('a lesson starts at step 1 (the finished diagram would give the answers away)', /step 1\/7/.test(ctxL), ctxL.match(/step \d+\/\d+/)?.[0])
check('session bar shows the Learn session', /Learn.*URL shortener/.test(await page.textContent('[data-testid=session-status]')))
const lmax = await page.evaluate(() => Number(document.querySelector('[data-testid=step]').max))
let lcross = [], lmoved = [], lbase = null
for (let n = 1; n <= lmax; n++) {
  await page.locator('[data-testid=step]').fill(String(n)); await sleep(250)
  const bx = await boxes(); lbase ??= bx
  lmoved.push(...sameBoxes(lbase, bx, Object.keys(bx)).map((k) => `step ${n}: ${k}`))
  lcross.push(...(await crossings()).map((c) => `step ${n}: ${c}`))
}
await page.screenshot({ path: path.join(SHOTS, 'lesson-url-shortener.png') })
check(`lesson diagram: ${lmax} steps, no edge through a card, nothing moves, no overlaps`, lmax === 7 && !lcross.length && !lmoved.length && !(await overlapsAll()).length, [...lcross, ...lmoved].join('; '))
const gpL = (await call('get_problem')).body
check('get_problem (Learn): lesson beats + recall, reference answers withheld', gpL.lesson?.beats.length === 7 && gpL.lesson.recall.length >= 3 && !JSON.stringify(gpL).includes('in-the-room'))
check('Learn allows a worked example (floor: worked)', !(await call('log_hint', { rung: 'worked', topic: 'base62' })).isError)
await waitTerm(/ANSWER: done \(41/, 20000)

// Design: Claude scribes; stage gates; floor = partial.
const sd = await call('start_session', { mode: 'design', problem: 'url-shortener' })
await page.waitForFunction(() => document.querySelector('[data-testid=step-panel]')?.textContent?.includes('your design'), null, { timeout: 15000 })
check('Design opens the learner\'s own blank canvas at stage "requirements"', !sd.isError && sd.body.diagram === 'url-shortener-design' && sd.body.stage === 'requirements')
check('Design refuses a worked example (below the floor)', (await call('log_hint', { rung: 'worked', topic: 'x' })).isError && !(await call('log_hint', { rung: 'partial', topic: 'id generation' })).isError)
const ss = await call('set_stage', { stage: 'estimation', summary: 'create + redirect, read-heavy' })
await sleep(300)
check('set_stage moves the gate and the session bar shows it', !ss.isError && /stage estimation/.test(await page.textContent('[data-testid=session-status]')))
const scribe = await call('apply_diagram', { spec: { id: 'url-shortener-design', title: 'URL shortener: your design', steps: [{ n: 1, title: 'Your design' }], groups: [],
  nodes: [{ id: 'c', type: 'client', label: 'Client', step: 1 }, { id: 'api', type: 'service', label: 'API', step: 1 }], edges: [{ id: 'e', from: 'c', to: 'api', step: 1 }] } })
check('Design: Claude can scribe on the learner\'s canvas', !scribe.isError && scribe.body.drawn === true)
const gpD = (await call('get_problem')).body
check('get_problem (Design): active scenario + stages, references withheld', !!gpD.scenario?.numbers && gpD.key.stages.length === 7 && !JSON.stringify(gpD).includes('in-the-room'))

// Mock: observe only; floor = binary; clock in the context.
const sm = await call('start_session', { mode: 'mock', problem: 'url-shortener' })
await page.waitForFunction(() => document.querySelector('[data-testid=step-panel]')?.textContent?.includes('mock interview'), null, { timeout: 15000 })
const noDraw = await call('apply_diagram', { spec: { id: 'url-shortener-mock', title: 'x', steps: [{ n: 1, title: 'x' }], groups: [], nodes: [{ id: 'a', type: 'service', label: 'A', step: 1 }, { id: 'b', type: 'database', label: 'B', step: 1 }], edges: [{ id: 'e', from: 'a', to: 'b', step: 1 }] } })
check('Mock: Claude is blocked from drawing (enforced by the server)', !sm.isError && noDraw.isError && /only observe/.test(JSON.stringify(noDraw.body)))
check('Mock: hints stop at a binary choice', (await call('log_hint', { rung: 'partial', topic: 'x' })).isError && !(await call('log_hint', { rung: 'binary', topic: 'cache' })).isError)
await page.fill('[data-testid=ask-input]', 'clarify'); await page.press('[data-testid=ask-input]', 'Enter')
const tm = await waitTerm(/PROMPT: clarify/, 20000)
const ctxM = tm.split('\n').filter((l) => l.startsWith('CONTEXT:')).at(-1) ?? ''
check('Mock context carries the server clock and hint count', /mode mock · problem url-shortener .* · stage requirements · elapsed \d+:\d\d of 45:00 · hints used 1 \(floor: binary\)/.test(ctxM), ctxM.slice(0, 220))
const chipsM = await page.locator('[data-testid=ask-chip]').allTextContents()
check('Mock: no "explain" help chips', chipsM.length > 0 && !chipsM.some((c) => /explain/i.test(c)), chipsM.join(' | '))
await call('log_event', { type: 'recall', detail: 'why read-heavy matters', correct: true })
await call('log_event', { type: 'mistake', detail: 'truncated hash, no collision handling' })
const pr = (await call('get_progress')).body.problems['url-shortener']
check('progress: sessions, modes, hints, mistakes and recall are tracked on disk', pr?.sessions === 3 && pr.modes.join() === 'learn,design,mock' && pr.hints === 3 && pr.mistakes.length === 1 && pr.recall.ok === 1 && fs.readdirSync(path.join(PROGRESS, 'sessions')).length === 3, JSON.stringify(pr))
await page.click('[data-testid=session-end]'); await sleep(300)
check('End returns to free mode', (await call('list_problems')).body.session.mode === 'free')
await page.screenshot({ path: path.join(SHOTS, 'session-bar.png') })

await page.evaluate(() => window.editor.user.updateUserPreferences({ colorScheme: 'dark' })); await page.evaluate(() => window.fit()); await sleep(300)
await page.screenshot({ path: path.join(SHOTS, 'chat-dark.png') })

check('server: no rejected or failed saves', !serverProblems.length, serverProblems.join(' | '))
const realErrors = errors.filter((e) => !/unload is not allowed/.test(e))
check('no page errors', !realErrors.length, realErrors.join(' | '))
// Restarting a live Claude (the eval harness does this per case): the killed process's late SessionEnd must not
// knock the new session back to "starting". Runs last: this client takes over the /pty panel.
{
  const w = new WebSocket(`ws://127.0.0.1:${PORT}/pty`, { headers: { origin: BASE } })
  let st = ''
  w.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.type === 'state') st = m.state })
  await new Promise((r) => w.on('open', r))
  await sleep(300)
  w.send(JSON.stringify({ type: 'restart' }))
  await sleep(5000) // new SessionStart (~1 s) and the old process's SessionEnd (1.5 s after the kill) have both landed
  check('restart of a live Claude ends idle (stale hooks from the killed process are refused)', st === 'idle', st)
  w.close()
}

await mcp.close(); await browser.close(); await stopServer()
console.log(failures.length ? `\n${failures.length} FAILED: ${failures.join('; ')}` : '\nALL PASS')
process.exit(failures.length ? 1 : 0)
