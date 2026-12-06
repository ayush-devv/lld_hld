import { ICON_TYPES, type DiagramSpec } from './types'

// Machine-readable errors so Claude can fix its own spec before anything reaches the canvas.
export interface SpecError { code: string; path: string; message: string }

export function validateSpec(spec: DiagramSpec): SpecError[] {
  const errs: SpecError[] = []
  const err = (code: string, path: string, message: string) => errs.push({ code, path, message })
  const stepNs = new Set(spec.steps.map((s) => s.n))
  const ids = new Map<string, string>()
  const claim = (id: string, path: string) => {
    if (ids.has(id)) err('duplicate_id', path, `id "${id}" already used at ${ids.get(id)}`)
    else ids.set(id, path)
  }

  const groups = new Map(spec.groups.map((g) => [g.id, g]))
  spec.groups.forEach((g, i) => {
    claim(g.id, `groups[${i}]`)
    if (g.parent && !groups.has(g.parent)) err('unknown_group', `groups[${i}].parent`, `parent group "${g.parent}" does not exist`)
    // cycle check
    const seen = new Set<string>()
    for (let cur: string | undefined = g.id; cur; cur = groups.get(cur)?.parent) {
      if (seen.has(cur)) { err('group_cycle', `groups[${i}]`, `group "${g.id}" is inside itself`); break }
      seen.add(cur)
    }
  })

  const nodes = new Map(spec.nodes.map((n) => [n.id, n]))
  spec.nodes.forEach((n, i) => {
    const p = `nodes[${i}]`
    claim(n.id, p)
    if (!(ICON_TYPES as readonly string[]).includes(n.type)) err('unknown_type', `${p}.type`, `"${n.type}" is not one of: ${ICON_TYPES.join(', ')}`)
    if (n.group && !groups.has(n.group)) err('unknown_group', `${p}.group`, `group "${n.group}" does not exist`)
    if (!stepNs.has(n.step)) err('unknown_step', `${p}.step`, `step ${n.step} is not declared in steps[]`)
    if (n.until !== undefined && n.until <= n.step) err('bad_until', `${p}.until`, 'until must be greater than step')
    if (!n.label.trim()) err('empty_label', `${p}.label`, 'label is empty')
  })

  const connected = new Set<string>()
  spec.edges.forEach((e, i) => {
    const p = `edges[${i}]`
    claim(e.id, p)
    if (!stepNs.has(e.step)) err('unknown_step', `${p}.step`, `step ${e.step} is not declared in steps[]`)
    for (const end of ['from', 'to'] as const) {
      const n = nodes.get(e[end])
      if (!n) { err('dangling_edge', `${p}.${end}`, `node "${e[end]}" does not exist`); continue }
      connected.add(n.id)
      if (e.step < n.step) err('edge_before_node', `${p}.step`, `edge appears at step ${e.step} but "${n.id}" only appears at step ${n.step}`)
      if (n.until !== undefined && (e.until === undefined || e.until > n.until))
        err('edge_outlives_node', `${p}.until`, `"${n.id}" disappears at step ${n.until}; the edge must too`)
    }
    if (e.from === e.to) err('self_edge', p, 'edge connects a node to itself')
  })

  spec.nodes.forEach((n, i) => {
    if (!connected.has(n.id)) err('orphan_node', `nodes[${i}]`, `"${n.id}" has no edges — why is it in the design?`)
  })
  return errs
}

// After layout: no two boxes may overlap (checked on absolute page coordinates).
export function findOverlaps(boxes: { id: string; x: number; y: number; w: number; h: number }[]): string[] {
  const out: string[] = []
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j]
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push(`${a.id} overlaps ${b.id}`)
    }
  return out
}
