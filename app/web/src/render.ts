// Spec + layout → tldraw shapes. Groups → frames, nodes → icon cards, edges → spec-edge (ELK route).
import { createShapeId, type Editor } from 'tldraw'
import { SPEC_EDGE } from './EdgeShape'
import { ICON_NODE } from './IconNodeShape'
import type { Layout } from './layout'
export { GROUP_PAD } from './layout'
import type { DiagramSpec } from '../../shared/types'

export const sid = (specId: string, id: string) => createShapeId(`${specId}:${id}`)
export const edgeColor = (e: { async?: boolean }) => (e.async ? '#b49cf5' : '#7d8594') // dark-theme colours; light picks its own

export function renderSpec(editor: Editor, spec: DiagramSpec, layout: Layout) {
  const nodeById = new Map(spec.nodes.map((n) => [n.id, n]))
  // A frame appears with its earliest member (node or sub-group).
  const groupStep = new Map<string, number>()
  const bump = (g: string | undefined, step: number) => {
    for (let cur = g; cur; cur = spec.groups.find((x) => x.id === cur)?.parent)
      groupStep.set(cur, Math.min(groupStep.get(cur) ?? Infinity, step))
  }
  spec.nodes.forEach((n) => bump(n.group, n.step))

  editor.run(() => {
    // Parents before children: groups in nesting order.
    const ordered = [...spec.groups].sort((a, b) => depth(spec, a.id) - depth(spec, b.id))
    for (const g of ordered) {
      const p = layout.groups.get(g.id)!
      editor.createShape({
        id: sid(spec.id, g.id), type: 'frame',
        parentId: g.parent ? sid(spec.id, g.parent) : undefined,
        x: p.x, y: p.y,
        props: { w: p.w, h: p.h, name: g.label, color: 'grey' },
        meta: { specId: spec.id, elementId: g.id, step: groupStep.get(g.id) ?? 1 },
      })
    }
    for (const n of spec.nodes) {
      const p = layout.nodes.get(n.id)!
      editor.createShape({
        id: sid(spec.id, n.id), type: ICON_NODE,
        parentId: n.group ? sid(spec.id, n.group) : undefined,
        x: p.x, y: p.y,
        props: { w: p.w, h: p.h, kind: n.type, label: n.label, tech: n.tech ?? '' },
        meta: { specId: spec.id, elementId: n.id, step: n.step, until: n.until ?? null },
      })
    }
    for (const e of spec.edges) {
      const r = layout.routes.get(e.id)!
      const box = (id: string) => ({ ...layout.abs.get(id)!, w: layout.nodes.get(id)!.w, h: layout.nodes.get(id)!.h })
      editor.createShape({
        id: sid(spec.id, e.id), type: SPEC_EDGE, x: 0, y: 0,
        props: {
          points: r.points, label: e.label ?? '', labelAt: r.label ?? null,
          dashed: !!e.async, color: edgeColor(e),
          fromId: sid(spec.id, e.from), toId: sid(spec.id, e.to),
          elkPoints: r.points, elkLabelAt: r.label ?? null, fromBox: box(e.from), toBox: box(e.to),
        },
        meta: { specId: spec.id, elementId: e.id, step: e.step, until: e.until ?? null },
      })
    }
  })
}

function depth(spec: DiagramSpec, gid: string): number {
  let d = 0
  for (let cur = spec.groups.find((g) => g.id === gid)?.parent; cur; cur = spec.groups.find((g) => g.id === cur)?.parent) d++
  return d
}
