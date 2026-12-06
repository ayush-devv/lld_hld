// Visual self-check on the rendered canvas: edges (spec-edges and native arrows) passing through icon cards.
import { getArrowInfo, type Editor, type TLShape, type TLShapeId } from 'tldraw'
import { SPEC_EDGE, type SpecEdgeShape } from './EdgeShape'
import { ICON_NODE } from './IconNodeShape'

const name = (s: TLShape) => (s.meta as { elementId?: string }).elementId ?? s.id

export function edgeCrossings(editor: Editor): string[] {
  const shown = editor.getCurrentPageShapes().filter((s) => !editor.isShapeHidden(s))
  const cards = shown.filter((s) => s.type === ICON_NODE).map((s) => ({ s, b: editor.getShapePageBounds(s.id)! }))
  const out: string[] = []
  for (const a of shown) {
    let pts: { x: number; y: number }[]
    let ends: Set<TLShapeId>
    if (a.type === SPEC_EDGE) {
      const e = a as SpecEdgeShape
      pts = e.props.points
      ends = new Set([e.props.fromId, e.props.toId] as TLShapeId[])
    } else if (a.type === 'arrow') {
      const info = getArrowInfo(editor, a.id) as { start: { point: { x: number; y: number } }; end: { point: { x: number; y: number } }; route?: { points: { x: number; y: number }[] } | null } | undefined
      if (!info) continue
      pts = info.route?.points ?? [info.start.point, info.end.point]
      ends = new Set(editor.getBindingsFromShape(a.id, 'arrow').map((b) => b.toId))
    } else continue
    const page = editor.getShapePageTransform(a.id).applyToPoints(pts)
    for (const { s, b } of cards) {
      if (ends.has(s.id)) continue
      const x0 = b.x + 3, x1 = b.x + b.w - 3, y0 = b.y + 3, y1 = b.y + b.h - 3
      for (let i = 0; i < page.length - 1; i++) {
        const p = page[i], q = page[i + 1]
        if (Math.max(p.x, q.x) > x0 && Math.min(p.x, q.x) < x1 && Math.max(p.y, q.y) > y0 && Math.min(p.y, q.y) < y1) {
          out.push(`${name(a)} crosses ${name(s)}`)
          break
        }
      }
    }
  }
  return out
}
