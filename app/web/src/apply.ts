// Spec → canvas. Two paths:
//  - fresh (no shapes of this diagram yet): ELK lays out the whole lesson once; steps only reveal.
//  - update (shapes exist): STABILITY RULE — existing nodes never move (including ones the user dragged). New nodes are placed
//    next to a neighbour at the offset ELK gives them, nudged to the nearest free spot; frames grow to fit (contents don't move);
//    removed elements are deleted; edges to/from anything new are routed around every card.
import { atom, type Box as TLBox, type Editor, type TLFrameShape, type TLShape, type TLShapeId } from 'tldraw'
import type { DiagramSpec } from '../../shared/types'
import { findOverlaps, validateSpec, type SpecError } from '../../shared/validate'
import { edgeCrossings } from './check'
import { rerouteEdges, SPEC_EDGE, type SpecEdgeShape } from './EdgeShape'
import { ICON_NODE, type IconNodeShape } from './IconNodeShape'
import { layoutSpec, type Layout } from './layout'
import { GROUP_PAD, renderSpec, sid, edgeColor } from './render'

const EMPTY: DiagramSpec = { id: '', title: 'Loading…', steps: [{ n: 1, title: '' }], groups: [], nodes: [], edges: [] }
export const spec$ = atom<DiagramSpec>('spec', EMPTY)
export const maxStepOf = (s: DiagramSpec) => Math.max(...s.steps.map((x) => x.n))
export const step$ = atom('step', 1)
export const report$ = atom<string>('report', 'connecting to the studio server…')

export interface ApplyReport {
  nodes: number; edges: number; groups: number; elkMs: number; overlaps: string[]; crossingsByStep: Record<number, string[]>
  mode: 'fresh' | 'update'; created: string[]; removed: string[]; kept: number
}
export type ApplyResult = { ok: true; report: ApplyReport } | { ok: false; errors: SpecError[] }

// Zoom to fit, but only into the part of the screen overlays leave free (palette left, step panel bottom, tldraw style panel right).
export function fitToFreeArea(editor: Editor, bounds: TLBox | undefined = editor.getCurrentPageBounds(), opts: { maxZoom?: number; ms?: number } = {}) {
  if (!bounds) return
  const vp = editor.getViewportScreenBounds()
  const pal = document.querySelector('[data-testid=palette]')?.getBoundingClientRect()
  const panel = document.querySelector('[data-testid=step-panel]')?.getBoundingClientRect()
  const style = document.querySelector('.tlui-style-panel')?.getBoundingClientRect()
  const left = (pal ? pal.right - vp.x : 116) + 24, top = 64, right = (style && style.width ? vp.x + vp.w - style.left : 0) + 24
  const bottom = (panel ? vp.y + vp.h - panel.top : 170) + 16
  const aw = vp.w - left - right, ah = vp.h - top - bottom
  if (aw < 200 || ah < 150) { editor.zoomToBounds(bounds, { animation: { duration: opts.ms ?? 0 } }); return }
  const z = Math.min(aw / Math.max(bounds.w, 1), ah / Math.max(bounds.h, 1), opts.maxZoom ?? 1)
  editor.setCamera({ x: (left + aw / 2) / z - (bounds.x + bounds.w / 2), y: (top + ah / 2) / z - (bounds.y + bounds.h / 2), z }, { animation: { duration: opts.ms ?? 0 } })
}

const meta = (s: TLShape) => s.meta as { specId?: string; elementId?: string; step?: number; until?: number | null }
type B = { x: number; y: number; w: number; h: number }
const hit = (a: B, b: B, m = 0) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m

export async function applySpec(editor: Editor, spec: DiagramSpec): Promise<ApplyResult> {
  const errors = validateSpec(spec)
  if (errors.length) return { ok: false, errors }
  const t0 = performance.now()
  const layout = await layoutSpec(spec)
  const elkMs = Math.round(performance.now() - t0)
  const existing = editor.getCurrentPageShapes().filter((s) => meta(s).specId === spec.id)
  let mode: ApplyReport['mode'], created: string[] = [], removed: string[] = []
  if (!existing.length) {
    mode = 'fresh'
    editor.run(() => {
      editor.deleteShapes(editor.getCurrentPageShapes().filter((s) => meta(s).specId).map((s) => s.id)) // another diagram's leftovers
      renderSpec(editor, spec, layout)
    })
    created = [...spec.groups, ...spec.nodes, ...spec.edges].map((x) => x.id)
  } else {
    mode = 'update'
    ;({ created, removed } = updateInPlace(editor, spec, layout, existing))
  }
  rerouteEdges(editor)
  spec$.set(spec)
  const cards = editor.getCurrentPageShapes().filter((s) => s.type === ICON_NODE && meta(s).specId === spec.id)
  const boxes = cards.map((s) => ({ id: meta(s).elementId!, ...editor.getShapePageBounds(s.id)! }))
  const keepStep = step$.get()
  const crossingsByStep: Record<number, string[]> = {}
  for (const s of spec.steps) { step$.set(s.n); const c = edgeCrossings(editor); if (c.length) crossingsByStep[s.n] = c }
  step$.set(mode === 'fresh' ? maxStepOf(spec) : Math.min(Math.max(keepStep, 1), maxStepOf(spec)))
  if (mode === 'fresh') fitToFreeArea(editor)
  const overlaps = findOverlaps(boxes)
  const nCross = Object.values(crossingsByStep).flat().length
  report$.set(`${spec.nodes.length} nodes · ${spec.edges.length} edges · ${spec.groups.length} groups · ELK ${elkMs} ms · overlaps: ${overlaps.length || 'none'} · crossings: ${nCross || 'none'}`)
  const kept = spec.nodes.length + spec.edges.length + spec.groups.length - created.length
  return { ok: true, report: { nodes: spec.nodes.length, edges: spec.edges.length, groups: spec.groups.length, elkMs, overlaps, crossingsByStep, mode, created, removed, kept } }
}

function updateInPlace(editor: Editor, spec: DiagramSpec, layout: Layout, existing: TLShape[]) {
  const byEl = new Map(existing.map((s) => [meta(s).elementId!, s]))
  const wanted = new Set([...spec.groups, ...spec.nodes, ...spec.edges].map((x) => x.id))
  const created: string[] = [], removed: string[] = []
  const page = editor.getCurrentPageId()
  const frameId = (g: string | undefined) => (g ? sid(spec.id, g) : page)
  const groupStep = new Map<string, number>()
  for (const n of spec.nodes) for (let g = n.group; g; g = spec.groups.find((x) => x.id === g)?.parent) groupStep.set(g, Math.min(groupStep.get(g) ?? Infinity, n.step))
  const depth = (g: string): number => { const p = spec.groups.find((x) => x.id === g)?.parent; return p ? 1 + depth(p) : 0 }
  // Frames that gain a member (new node, new sub-frame, or something moved into them) grow to fit — and only those, so a
  // reload or a no-op update never changes anything the user arranged.
  const touched = new Set<string>()
  const touch = (g: string | undefined) => { for (let cur = g; cur; cur = spec.groups.find((x) => x.id === cur)?.parent) touched.add(cur) }

  editor.run(() => {
    // 1. New frames (parents first), provisional size; fitted in step 5.
    for (const g of [...spec.groups].sort((a, b) => depth(a.id) - depth(b.id))) {
      const meta_ = { specId: spec.id, elementId: g.id, step: groupStep.get(g.id) ?? 1 }
      const s = byEl.get(g.id)
      if (s) { editor.updateShape({ id: s.id, type: 'frame', props: { name: g.label }, meta: meta_ }); continue }
      editor.createShape({ id: sid(spec.id, g.id), type: 'frame', x: 0, y: 0, props: { w: 10, h: 10, name: g.label, color: 'grey' }, meta: meta_ })
      created.push(g.id); touch(g.id)
    }
    // 2. Existing nodes: update content in place; new/changed group = reparent (page position kept).
    for (const n of spec.nodes) {
      const s = byEl.get(n.id) as IconNodeShape | undefined
      if (!s) continue
      editor.updateShape({ id: s.id, type: ICON_NODE, props: { kind: n.type, label: n.label, tech: n.tech ?? '' }, meta: { specId: spec.id, elementId: n.id, step: n.step, until: n.until ?? null } })
    }
    // 3. New nodes: next to a neighbour, at ELK's relative offset, nudged to the nearest free spot.
    const taken: B[] = editor.getCurrentPageShapes().filter((s) => s.type === ICON_NODE).map((s) => editor.getShapePageBounds(s.id)!)
    const placed = new Map<string, B>()
    const pos = (id: string) => placed.get(id) ?? (byEl.get(id) ? editor.getShapePageBounds(byEl.get(id)!.id)! : undefined)
    const all = editor.getCurrentPageBounds()
    // Frames of OTHER groups are obstacles too: a new node must not land inside a group it doesn't belong to.
    const ancestors = (g: string | undefined) => { const out = new Set<string>(); for (let cur = g; cur; cur = spec.groups.find((x) => x.id === cur)?.parent) out.add(cur); return out }
    const frames = spec.groups.filter((g) => byEl.has(g.id)).map((g) => ({ g: g.id, b: editor.getShapePageBounds(sid(spec.id, g.id))! }))
    const fresh = spec.nodes.filter((n) => !byEl.has(n.id)).sort((a, b) => layout.abs.get(a.id)!.x - layout.abs.get(b.id)!.x || layout.abs.get(a.id)!.y - layout.abs.get(b.id)!.y)
    for (const n of fresh) {
      const w = layout.nodes.get(n.id)!.w, h = layout.nodes.get(n.id)!.h
      const nb = spec.edges.flatMap((e) => (e.from === n.id ? [e.to] : e.to === n.id ? [e.from] : [])).find((id) => pos(id))
      const me = layout.abs.get(n.id)!
      const want = nb ? { x: pos(nb)!.x + me.x - layout.abs.get(nb)!.x, y: pos(nb)!.y + me.y - layout.abs.get(nb)!.y } : { x: (all ? all.maxX : 0) + 120, y: all ? all.y : 0 }
      const anc = ancestors(n.group)
      const at = freeSpot({ ...want, w, h }, [...taken, ...frames.filter((f) => !anc.has(f.g)).map((f) => f.b)])
      taken.push(at); placed.set(n.id, at)
      editor.createShape({ id: sid(spec.id, n.id), type: ICON_NODE, x: at.x, y: at.y, props: { w, h, kind: n.type, label: n.label, tech: n.tech ?? '' }, meta: { specId: spec.id, elementId: n.id, step: n.step, until: n.until ?? null } })
      created.push(n.id); touch(n.group)
    }
    // 4. Parents: frames into their parent frame, nodes into their group (reparentShapes keeps page position).
    //    New frames are first moved over their members so they enclose them before fitting.
    for (const g of [...spec.groups].sort((a, b) => depth(a.id) - depth(b.id))) {
      const f = editor.getShape(sid(spec.id, g.id))!
      if (created.includes(g.id)) {
        const memberIds = descendantsOf(spec, g.id).map((id) => sid(spec.id, id)).filter((id) => editor.getShape(id))
        const bb = unionBounds(memberIds.map((id) => editor.getShapePageBounds(id)!))
        if (bb) editor.updateShape({ id: f.id, type: 'frame', x: bb.x - GROUP_PAD.left, y: bb.y - GROUP_PAD.top, props: { w: bb.w + GROUP_PAD.left + GROUP_PAD.right, h: bb.h + GROUP_PAD.top + GROUP_PAD.bottom } })
      }
      if (f.parentId !== frameId(g.parent)) { editor.reparentShapes([f.id], frameId(g.parent)); touch(g.parent) }
    }
    for (const n of spec.nodes) {
      const s = editor.getShape(sid(spec.id, n.id))!
      if (s.parentId !== frameId(n.group)) { editor.reparentShapes([s.id], frameId(n.group)); touch(n.group) }
    }
    // 5. Frames grow to contain their members (deepest first, so growth propagates outwards). Contents never move on the page.
    for (const g of [...spec.groups].sort((a, b) => depth(b.id) - depth(a.id))) if (touched.has(g.id)) fitFrame(editor, sid(spec.id, g.id))
    // 6. Edges: update or create (new ones get routed by rerouteEdges).
    for (const e of spec.edges) {
      const s = byEl.get(e.id) as SpecEdgeShape | undefined
      const ends = { fromId: sid(spec.id, e.from), toId: sid(spec.id, e.to) }
      const props = { label: e.label ?? '', dashed: !!e.async, color: edgeColor(e), ...ends }
      const meta_ = { specId: spec.id, elementId: e.id, step: e.step, until: e.until ?? null }
      if (s) {
        const moved = s.props.fromId !== ends.fromId || s.props.toId !== ends.toId
        editor.updateShape({ id: s.id, type: SPEC_EDGE, props: moved ? { ...props, elkPoints: [], elkLabelAt: null } : props, meta: meta_ })
      } else {
        const box = (id: TLShapeId) => { const b = editor.getShapePageBounds(id)!; return { x: b.x, y: b.y, w: b.w, h: b.h } }
        editor.createShape({ id: sid(spec.id, e.id), type: SPEC_EDGE, x: 0, y: 0, props: { ...props, points: [], labelAt: null, elkPoints: [], elkLabelAt: null, fromBox: box(ends.fromId), toBox: box(ends.toId) }, meta: meta_ })
        created.push(e.id)
      }
    }
    // 7. Removed elements: edges, then nodes, then frames (kept children were reparented already, so they survive).
    const gone = existing.filter((s) => !wanted.has(meta(s).elementId!))
    const order = (s: TLShape) => (s.type === SPEC_EDGE ? 0 : s.type === ICON_NODE ? 1 : 2)
    for (const s of gone.sort((a, b) => order(a) - order(b))) {
      if (s.type === 'frame') editor.reparentShapes(editor.getSortedChildIdsForParent(s.id), s.parentId) // user shapes inside survive
      editor.deleteShape(s.id); removed.push(meta(s).elementId!)
    }
  })
  return { created, removed }
}

function descendantsOf(spec: DiagramSpec, g: string): string[] {
  const kids = spec.groups.filter((x) => x.parent === g).map((x) => x.id)
  return [...spec.nodes.filter((n) => n.group === g).map((n) => n.id), ...kids, ...kids.flatMap((k) => descendantsOf(spec, k))]
}
function unionBounds(bs: B[]): B | null {
  if (!bs.length) return null
  const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y))
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y }
}

// Grow a frame so every child fits with padding. If it grows left/up, its origin moves, so children shift back by the same
// amount: page positions stay exactly where they were.
function fitFrame(editor: Editor, id: TLShapeId) {
  const f = editor.getShape<TLFrameShape>(id)
  if (!f) return
  const kids = editor.getSortedChildIdsForParent(id)
  const bb = unionBounds(kids.map((k) => editor.getShapePageBounds(k)!).filter(Boolean))
  if (!bb) return
  const cur = editor.getShapePageBounds(id)!
  const need = { x: bb.x - GROUP_PAD.left, y: bb.y - GROUP_PAD.top, r: bb.x + bb.w + GROUP_PAD.right, b: bb.y + bb.h + GROUP_PAD.bottom }
  const nx = Math.min(cur.x, need.x), ny = Math.min(cur.y, need.y), nr = Math.max(cur.maxX, need.r), nb = Math.max(cur.maxY, need.b)
  if (nx === cur.x && ny === cur.y && nr === cur.maxX && nb === cur.maxY) return
  const dx = cur.x - nx, dy = cur.y - ny
  editor.updateShape({ id, type: 'frame', x: f.x - dx, y: f.y - dy, props: { w: nr - nx, h: nb - ny } })
  if (dx || dy) editor.updateShapes(kids.map((k) => { const c = editor.getShape(k)!; return { id: k, type: c.type, x: c.x + dx, y: c.y + dy } }))
}

// Nearest spot to `want` (rings of 40px) that keeps 40px clear of every card.
function freeSpot(want: B, taken: B[]): B {
  const STEP = 40, M = 40
  for (let r = 0; r <= 40; r++) {
    const ring: B[] = []
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) if (Math.max(Math.abs(i), Math.abs(j)) === r) ring.push({ ...want, x: want.x + i * STEP, y: want.y + j * STEP })
    ring.sort((a, b) => Math.hypot(a.x - want.x, a.y - want.y) - Math.hypot(b.x - want.x, b.y - want.y))
    const ok = ring.find((c) => !taken.some((t) => hit(c, t, M)))
    if (ok) return ok
  }
  return want
}

