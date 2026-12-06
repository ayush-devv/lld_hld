// Spike (c) verifier: screenshots every step and asserts the exit test
// "renders aligned; nothing moves between steps; arrows stay bound when a node is dragged".
// Usage: npx vite preview --port 5318 &  then  node shoot.mjs [outDir]
import { chromium } from 'playwright-core'
import fs from 'node:fs'

const URL = process.env.URL || 'http://127.0.0.1:5318/?link=off' // link=off: never take over a running session's canvas link
const out = process.argv[2] || 'shots'
fs.mkdirSync(out, { recursive: true })

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 })
const logs = []
page.on('console', (m) => m.type() === 'error' && logs.push(m.text()))
page.on('pageerror', (e) => logs.push(String(e)))
page.on('response', (r) => r.status() >= 400 && logs.push(`HTTP ${r.status()} ${r.url()}`))
await page.goto(URL)
await page.waitForFunction(() => window.spikeReport, null, { timeout: 20000 })
const report = await page.evaluate(() => window.spikeReport)
console.log('report', JSON.stringify(report))

const snapshot = () => page.evaluate(() => {
  const ed = window.editor
  const res = {}
  for (const s of ed.getCurrentPageShapes()) {
    if (s.type === 'arrow' || s.type === 'spec-edge') continue
    const b = ed.getShapePageBounds(s.id)
    res[s.meta.elementId] = [Math.round(b.x), Math.round(b.y), Math.round(b.w), Math.round(b.h)]
  }
  const shown = ed.getCurrentPageShapes().filter((s) => !ed.isShapeHidden(s))
  const visible = shown.map((s) => s.meta.elementId)
  // Edge-through-node check: every segment of every visible arrow's routed path vs every visible card
  // (excluding the arrow's own endpoints). Boxes shrunk by 3px so touching an edge doesn't count.
  const cards = shown.filter((s) => s.type === 'icon-node').map((s) => ({ s, b: ed.getShapePageBounds(s.id) }))
  const crossings = []
  for (const a of shown.filter((s) => s.type === 'arrow' || s.type === 'spec-edge')) {
    let pts, ends
    if (a.type === 'spec-edge') { pts = a.props.points; ends = new Set([a.props.fromId, a.props.toId]) }
    else {
      const info = window.getArrowInfo(ed, a)
      pts = info?.route?.points ?? (info ? [info.start.point, info.end.point] : [])
      ends = new Set(ed.getBindingsFromShape(a.id, 'arrow').map((b) => b.toId))
    }
    const page = ed.getShapePageTransform(a.id).applyToPoints(pts)
    for (const { s, b } of cards) {
      if (ends.has(s.id)) continue
      const x0 = b.x + 3, x1 = b.x + b.w - 3, y0 = b.y + 3, y1 = b.y + b.h - 3
      for (let i = 0; i < page.length - 1; i++) {
        const p = page[i], q = page[i + 1]
        const minx = Math.min(p.x, q.x), maxx = Math.max(p.x, q.x), miny = Math.min(p.y, q.y), maxy = Math.max(p.y, q.y)
        if (maxx > x0 && minx < x1 && maxy > y0 && miny < y1) { crossings.push(`${a.meta.elementId} crosses ${s.meta.elementId}`); break }
      }
    }
  }
  return { res, visible, crossings }
})

const steps = await page.evaluate(() => Number(document.querySelector('[data-testid=step]').max))
let base = null
const failures = []
for (let n = 1; n <= steps; n++) {
  await page.locator('[data-testid=step]').fill(String(n))
  await page.waitForTimeout(400)
  const snap = await snapshot()
  if (!base) base = snap.res
  for (const [id, box] of Object.entries(snap.res))
    if (JSON.stringify(box) !== JSON.stringify(base[id])) failures.push(`step ${n}: ${id} moved ${base[id]} → ${box}`)
  console.log(`step ${n}: ${snap.visible.length} visible, ${snap.crossings.length} edge-through-node crossings ${snap.crossings.join('; ')}`)
  for (const c of snap.crossings) failures.push(`step ${n}: ${c}`)
  await page.screenshot({ path: `${out}/step-${n}.png` })
}

// Overlays must not cover the diagram after fit, and our link badge must not sit on tldraw's license badge.
const overlay = await page.evaluate(() => {
  const ed = window.editor
  const r = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } }
  const hit = (a, b) => a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  const covers = []
  const vp = ed.getViewportScreenBounds()
  for (const s of ed.getCurrentPageShapes().filter((x) => (x.type === 'icon-node' || x.type === 'frame') && !ed.isShapeHidden(x))) {
    const b = ed.getShapePageBounds(s.id), tl = ed.pageToScreen({ x: b.x, y: b.y }), br = ed.pageToScreen({ x: b.x + b.w, y: b.y + b.h })
    const box = { x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y }
    for (const sel of ['[data-testid=palette]', '[data-testid=step-panel]', '.tlui-style-panel']) if (hit(box, r(sel))) covers.push(`${sel} covers ${s.meta.elementId}`)
    if (box.x < vp.x || box.y < vp.y || box.x + box.w > vp.x + vp.w || box.y + box.h > vp.y + vp.h) covers.push(`${s.meta.elementId} off-screen`)
  }
  const wm = [...document.querySelectorAll('[class*=tl-watermark]')].map((e) => e.getBoundingClientRect()).find((b) => b.width > 0)
  const badge = r('[data-testid=studio-link]')
  return { covers, badgeOnWatermark: !!(wm && hit(badge, { x: wm.x, y: wm.y, w: wm.width, h: wm.height })), watermarkFound: !!wm }
})
console.log('overlay', JSON.stringify(overlay))
for (const c of overlay.covers) failures.push(`after fit: ${c}`)
if (overlay.badgeOnWatermark) failures.push('Claude-link badge overlaps the tldraw license badge')

// Detail shot at 100% zoom around the data tier: arrowheads, labels, dashed async edges legible?
await page.evaluate(() => {
  const ed = window.editor
  const data = ed.getCurrentPageShapes().find((s) => s.meta.elementId === 'data')
  const b = ed.getShapePageBounds(data.id)
  ed.setCamera({ x: -(b.x - 420), y: -(b.y - 120), z: 1 })
})
await page.waitForTimeout(300)
await page.screenshot({ path: `${out}/detail-100pct.png` })
await page.evaluate(() => { window.fit() })
const fresh = await page.evaluate(() => window.editor.getSnapshot())

// Drag tests. Edge endpoints must sit on their nodes' borders after (1) dragging one node, (2) dragging a whole frame.
const dragCheck = (moveId, dx, dy) => page.evaluate(([moveId, dx, dy]) => {
  const ed = window.editor
  const target = ed.getCurrentPageShapes().find((s) => s.meta.elementId === moveId)
  ed.updateShape({ id: target.id, type: target.type, x: target.x + dx, y: target.y + dy })
  const onBorder = (p, b) => p.x >= b.x - 1 && p.x <= b.x + b.w + 1 && p.y >= b.y - 1 && p.y <= b.y + b.h + 1 &&
    (Math.abs(p.x - b.x) < 1.5 || Math.abs(p.x - b.x - b.w) < 1.5 || Math.abs(p.y - b.y) < 1.5 || Math.abs(p.y - b.y - b.h) < 1.5)
  const bad = []
  let checked = 0
  for (const e of ed.getCurrentPageShapes().filter((s) => s.type === 'spec-edge')) {
    const pts = e.props.points
    const fb = ed.getShapePageBounds(e.props.fromId), tb = ed.getShapePageBounds(e.props.toId)
    checked++
    if (!onBorder(pts[0], fb) || !onBorder(pts[pts.length - 1], tb)) bad.push(e.meta.elementId)
  }
  return { moved: moveId, checked, detached: bad }
}, [moveId, dx, dy])
for (const [id, dx, dy] of [['app2', 60, 40], ['data', 80, 60]]) {
  const r = await dragCheck(id, dx, dy)
  const { crossings } = await snapshot()
  console.log('drag', JSON.stringify(r), `crossings: ${crossings.length}`)
  if (r.detached.length) failures.push(`drag ${id}: edges detached ${r.detached.join(', ')}`)
  for (const c of crossings) failures.push(`after drag ${id}: ${c}`)
  await page.screenshot({ path: `${out}/after-drag-${id}.png` })
}

// Single-node drag stress: move each node far from its slot (fresh diagram each time). Edges must stay attached and
// clear of every other card, unless the moved card was dropped on top of another one (then a crossing is unavoidable).
const stress = { cases: 0, skippedOverlap: 0, crossings: [], detached: [], worstMs: 0 }
for (const id of ['web', 'dns', 'app1', 'lb', 'app2', 'db', 'rep1', 'cache', 'cdn', 'blob', 'gw']) {
  for (const [dx, dy] of [[260, 0], [0, 220], [-240, 160]]) {
    await page.evaluate((snap) => { window.editor.loadSnapshot(snap); window.editor.selectNone() }, fresh)
    const t0 = Date.now()
    const r = await dragCheck(id, dx, dy)
    const ms = Date.now() - t0
    const overlapped = await page.evaluate((id) => {
      const ed = window.editor, me = ed.getCurrentPageShapes().find((s) => s.meta.elementId === id), a = ed.getShapePageBounds(me.id)
      return ed.getCurrentPageShapes().some((s) => s.type === 'icon-node' && s.id !== me.id && (() => { const b = ed.getShapePageBounds(s.id); return a.x < b.x + b.w + 20 && b.x < a.x + a.w + 20 && a.y < b.y + b.h + 20 && b.y < a.y + a.h + 20 })())
    }, id)
    if (overlapped) { stress.skippedOverlap++; continue }
    stress.cases++; stress.worstMs = Math.max(stress.worstMs, ms)
    const { crossings } = await snapshot()
    crossings.forEach((c) => stress.crossings.push(`${id} ${dx},${dy}: ${c}`))
    r.detached.forEach((d) => stress.detached.push(`${id} ${dx},${dy}: ${d}`))
    if (stress.cases <= 3) await page.screenshot({ path: `${out}/stress-${stress.cases}-${id}.png` })
  }
}
console.log('stress', JSON.stringify({ ...stress, crossings: stress.crossings.length, detached: stress.detached.length }))
stress.crossings.forEach((c) => failures.push(`stress: ${c}`)); stress.detached.forEach((d) => failures.push(`stress detached: ${d}`))
await page.evaluate((snap) => { window.editor.loadSnapshot(snap) }, fresh)

// "You draw" test: place two icons from the palette (real clicks), connect them with a native tldraw arrow bound
// to both (what the arrow tool produces), drag one icon: bindings must survive and the arrow must follow.
await page.evaluate(() => { window.editor.selectNone(); window.editor.setCamera({ x: 0, y: 2000, z: 1 }) })
await page.click('[data-icon=database]')
await page.evaluate(() => { const ed = window.editor; const s = ed.getSelectedShapes()[0]; ed.updateShape({ id: s.id, type: s.type, x: s.x - 250 }) })
await page.click('[data-icon=queue]')
const userDraw = await page.evaluate(() => {
  const ed = window.editor
  const mine = ed.getCurrentPageShapes().filter((s) => s.type === 'icon-node' && s.meta.step === undefined)
  if (mine.length !== 2) return { error: `expected 2 user icons, got ${mine.length}` }
  const [a, b] = mine
  const arrowId = 'shape:user-arrow'
  ed.createShape({ id: arrowId, type: 'arrow', x: 0, y: 0, props: { start: { x: a.x, y: a.y }, end: { x: b.x, y: b.y } } })
  for (const [terminal, to] of [['start', a], ['end', b]])
    ed.createBinding({ type: 'arrow', fromId: arrowId, toId: to.id, props: { terminal, normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: 'none' } })
  const before = JSON.stringify(ed.getShapePageBounds(arrowId))
  ed.updateShape({ id: b.id, type: b.type, x: b.x + 120, y: b.y + 90 })
  const after = JSON.stringify(ed.getShapePageBounds(arrowId))
  return { icons: mine.map((s) => s.props.kind), bindings: ed.getBindingsFromShape(arrowId, 'arrow').length, followed: before !== after }
})
console.log('user-draw', JSON.stringify(userDraw))
if (userDraw.error || userDraw.bindings !== 2 || !userDraw.followed) failures.push(`user-draw: ${JSON.stringify(userDraw)}`)
await page.evaluate(() => { window.editor.selectNone(); window.fit() })
await page.waitForTimeout(300)
await page.screenshot({ path: `${out}/user-drawn.png` })

// Dark theme shot of the fresh diagram (default is light): same layout, theme only.
await page.evaluate((snap) => { window.editor.loadSnapshot(snap); window.editor.selectNone(); window.editor.user.updateUserPreferences({ colorScheme: 'dark' }); window.fit() }, fresh)
await page.waitForTimeout(400)
await page.screenshot({ path: `${out}/step-5-dark.png` })
await page.evaluate(() => window.editor.user.updateUserPreferences({ colorScheme: 'light' }))

if (report.overlaps.length) failures.push(`overlaps: ${report.overlaps.join(', ')}`)
if (logs.length) console.log('console errors:\n ' + logs.join('\n '))
console.log(failures.length ? `FAIL\n ${failures.join('\n ')}` : 'PASS: aligned, no overlaps, no edge crosses a node, nothing moves between steps, edges follow node and frame drags, user-placed icons + native arrows bind and follow')
await browser.close()
process.exit(failures.length ? 1 : 0)
