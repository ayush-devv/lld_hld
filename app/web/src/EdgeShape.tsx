// Spec edge: draws ELK's obstacle-avoiding orthogonal route (native elbow arrows can't follow bend points,
// so some cut through nodes). Points are in page space (shape sits at 0,0 on the page).
// When endpoints move, rerouteEdges() rewrites the points: translate the ELK route if both ends moved
// together (frame drag) and it is still clear; otherwise route around every card (route.ts).
import { CHROME } from './icons'
import { crossesAny, routeAround } from './route'
import { Polyline2d, ShapeUtil, SVGContainer, T, Vec, type Editor, type RecordProps, type TLShape, type TLShapeId } from 'tldraw'

export const SPEC_EDGE = 'spec-edge'
type Pt = { x: number; y: number }
type Box = { x: number; y: number; w: number; h: number }

declare module 'tldraw' {
  interface TLGlobalShapePropsMap {
    [SPEC_EDGE]: {
      points: Pt[]; label: string; labelAt: Pt | null; dashed: boolean; color: string
      fromId: string; toId: string // icon-node shape ids
      // as laid out by ELK — lets us restore/translate the clean route
      elkPoints: Pt[]; elkLabelAt: Pt | null; fromBox: Box; toBox: Box
    }
  }
}
export type SpecEdgeShape = TLShape<typeof SPEC_EDGE>

const vec = T.object({ x: T.number, y: T.number })
const box = T.object({ x: T.number, y: T.number, w: T.number, h: T.number })

export class SpecEdgeShapeUtil extends ShapeUtil<SpecEdgeShape> {
  static override type = SPEC_EDGE
  static override props: RecordProps<SpecEdgeShape> = {
    points: T.arrayOf(vec), label: T.string, labelAt: vec.nullable(), dashed: T.boolean, color: T.string,
    fromId: T.string, toId: T.string, elkPoints: T.arrayOf(vec), elkLabelAt: vec.nullable(), fromBox: box, toBox: box,
  }
  getDefaultProps(): SpecEdgeShape['props'] {
    const b = { x: 0, y: 0, w: 0, h: 0 }
    return { points: [], label: '', labelAt: null, dashed: false, color: '#8b93a1', fromId: '', toId: '', elkPoints: [], elkLabelAt: null, fromBox: b, toBox: b }
  }
  override canResize() { return false }
  override canEdit() { return false }
  override hideSelectionBoundsFg() { return true }
  override hideSelectionBoundsBg() { return true }

  getGeometry(shape: SpecEdgeShape) {
    const pts = shape.props.points.length >= 2 ? shape.props.points : [{ x: 0, y: 0 }, { x: 1, y: 0 }]
    return new Polyline2d({ points: pts.map((p) => new Vec(p.x, p.y)) })
  }

  component(shape: SpecEdgeShape) {
    const { points, label, labelAt, dashed } = shape.props
    if (points.length < 2) return null
    const d = roundedPath(points, 8)
    const head = arrowHead(points[points.length - 2], points[points.length - 1])
    const dark = this.editor.user.getIsDarkMode(), ui = dark ? CHROME.dark : CHROME.light
    const color = dark ? shape.props.color : dashed ? '#7950f2' : '#868e96' // stored colours are tuned for dark
    return (
      <SVGContainer style={{ overflow: 'visible' }}>
        <path d={d} fill="none" stroke={color} strokeWidth={1.5} strokeDasharray={dashed ? '6 5' : undefined} strokeLinejoin="round" />
        <path d={head} fill={color} />
        {label && labelAt && (
          <g transform={`translate(${labelAt.x}, ${labelAt.y})`}>
            <rect x={-(label.length * 6.2 + 12) / 2} y={-9} width={label.length * 6.2 + 12} height={18} rx={9} fill={ui.pill} stroke={ui.border} />
            <text textAnchor="middle" dominantBaseline="central" fill={ui.pillText} fontSize={11} fontFamily="Inter, -apple-system, system-ui, sans-serif">{label}</text>
          </g>
        )}
      </SVGContainer>
    )
  }

  getIndicatorPath(shape: SpecEdgeShape) {
    return new Path2D(roundedPath(shape.props.points, 8))
  }
}

function roundedPath(pts: Pt[], r: number): string {
  if (pts.length < 2) return ''
  let d = `M ${pts[0].x} ${pts[0].y}`
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1], c = pts[i], n = pts[i + 1]
    const r1 = Math.min(r, Vec.Dist(p, c) / 2, Vec.Dist(c, n) / 2)
    const a = Vec.Lrp(c, p, r1 / (Vec.Dist(c, p) || 1)), b = Vec.Lrp(c, n, r1 / (Vec.Dist(c, n) || 1))
    d += ` L ${a.x} ${a.y} Q ${c.x} ${c.y} ${b.x} ${b.y}`
  }
  const last = pts[pts.length - 1]
  return d + ` L ${last.x} ${last.y}`
}

function arrowHead(from: Pt, tip: Pt, len = 8, half = 4): string {
  const u = Vec.Uni(Vec.Sub(tip, from)), n = Vec.Per(u) // static forms: instance .per()/.uni() mutate
  const base = Vec.Sub(tip, Vec.Mul(u, len))
  const l = Vec.Add(base, Vec.Mul(n, half)), r = Vec.Sub(base, Vec.Mul(n, half))
  return `M ${tip.x} ${tip.y} L ${l.x} ${l.y} L ${r.x} ${r.y} Z`
}

// ---------- rerouting when nodes move ----------
function fallbackRoute(a: Box, b: Box): { points: Pt[]; labelAt: Pt } {
  const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
  const dx = bc.x - ac.x, dy = bc.y - ac.y
  let pts: Pt[]
  if (Math.abs(dx) >= Math.abs(dy)) {
    const s = { x: dx > 0 ? a.x + a.w : a.x, y: ac.y }, e = { x: dx > 0 ? b.x : b.x + b.w, y: bc.y }
    const mx = (s.x + e.x) / 2
    pts = [s, { x: mx, y: s.y }, { x: mx, y: e.y }, e]
  } else {
    const s = { x: ac.x, y: dy > 0 ? a.y + a.h : a.y }, e = { x: bc.x, y: dy > 0 ? b.y : b.y + b.h }
    const my = (s.y + e.y) / 2
    pts = [s, { x: s.x, y: my }, { x: e.x, y: my }, e]
  }
  return { points: pts, labelAt: { x: (pts[1].x + pts[2].x) / 2, y: (pts[1].y + pts[2].y) / 2 } }
}

export function rerouteEdges(editor: Editor) {
  const updates: { id: TLShapeId; type: typeof SPEC_EDGE; props: Partial<SpecEdgeShape['props']> }[] = []
  // Obstacles: every icon card on the page (tutor's and the user's), hidden ones included so routes don't change on step reveal.
  const cards = editor.getCurrentPageShapes().filter((s) => s.type === 'icon-node')
    .map((s) => { const b = editor.getShapePageBounds(s.id)!; return { id: s.id as string, box: { x: b.x, y: b.y, w: b.w, h: b.h } } })
  for (const s of editor.getCurrentPageShapes()) {
    if (s.type !== SPEC_EDGE) continue
    const e = s as SpecEdgeShape
    const fb = editor.getShapePageBounds(e.props.fromId as TLShapeId), tb = editor.getShapePageBounds(e.props.toId as TLShapeId)
    if (!fb || !tb) continue
    const f = { x: fb.x, y: fb.y, w: fb.w, h: fb.h }, t = { x: tb.x, y: tb.y, w: tb.w, h: tb.h }
    const dxF = f.x - e.props.fromBox.x, dyF = f.y - e.props.fromBox.y
    const dxT = t.x - e.props.toBox.x, dyT = t.y - e.props.toBox.y
    const others = cards.filter((c) => c.id !== e.props.fromId && c.id !== e.props.toId).map((c) => c.box)
    let next: { points: Pt[]; labelAt: Pt | null } | null = null
    if (e.props.elkPoints.length >= 2 && Math.abs(dxF - dxT) < 0.5 && Math.abs(dyF - dyT) < 0.5) {
      // unmoved, or moved together (frame drag): ELK route, translated — unless a moved card now sits on it
      const mv = (p: Pt) => ({ x: p.x + dxF, y: p.y + dyF })
      const elk = { points: e.props.elkPoints.map(mv), labelAt: e.props.elkLabelAt && mv(e.props.elkLabelAt) }
      if (!crossesAny(elk.points, others)) next = elk
    }
    next ??= routeAround(f, t, cards.map((c) => c.box)) ?? fallbackRoute(f, t)
    if (JSON.stringify(next.points) !== JSON.stringify(e.props.points)) updates.push({ id: e.id, type: SPEC_EDGE, props: next })
  }
  if (updates.length) editor.updateShapes(updates)
}

// Runs synchronously inside the same transaction as the move, so a drag + its reroute is one undo step.
export function registerEdgeRerouting(editor: Editor) {
  return editor.sideEffects.registerAfterChangeHandler('shape', (prev, next) => {
    if (next.type === SPEC_EDGE) return
    if (prev.x === next.x && prev.y === next.y && prev.parentId === next.parentId) return
    rerouteEdges(editor)
  })
}
