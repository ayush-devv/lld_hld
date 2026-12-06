// ELK lays out the WHOLE lesson graph once (all steps). Steps only reveal; nothing ever moves.
// ELK runs in a Web Worker so a big layout never freezes the canvas.
import ELK, { type ElkNode, type ElkExtendedEdge } from 'elkjs/lib/elk-api.js'
import elkWorkerUrl from 'elkjs/lib/elk-worker.min.js?url'
import type { DiagramSpec } from '../../shared/types'

export const NODE_W = 132
export const NODE_H = 104
export const GROUP_PAD = { top: 52, left: 28, bottom: 28, right: 28 } // frame padding (title bar on top)
const GROUP_PAD_ELK = `[top=${GROUP_PAD.top},left=${GROUP_PAD.left},bottom=${GROUP_PAD.bottom},right=${GROUP_PAD.right}]`

export interface Placed { id: string; x: number; y: number; w: number; h: number; parent?: string } // x/y relative to parent
type Pt = { x: number; y: number }
export interface Layout {
  nodes: Map<string, Placed>; groups: Map<string, Placed>; abs: Map<string, Pt>
  routes: Map<string, { points: Pt[]; label?: Pt }> // absolute ELK route (start, bends, end) + label centre
}

// Rough label box so ELK reserves room for it (11px sans ≈ 6.2px per char).
export const labelSize = (text: string) => ({ width: Math.ceil(text.length * 6.2) + 12, height: 18 })

const elk = new ELK({ workerUrl: elkWorkerUrl })

export async function layoutSpec(spec: DiagramSpec): Promise<Layout> {
  // Spacing options don't inherit into nested groups, so every group gets the same set.
  const SPACING = {
    'elk.layered.spacing.nodeNodeBetweenLayers': '70',
    'elk.spacing.nodeNode': '56',
    'elk.layered.spacing.edgeNodeBetweenLayers': '24',
    'elk.spacing.edgeNode': '30',
    'elk.spacing.edgeEdge': '16',
  }
  const elkGroup = new Map<string, ElkNode>()
  for (const g of spec.groups)
    elkGroup.set(g.id, { id: g.id, children: [], layoutOptions: { 'elk.padding': GROUP_PAD_ELK, ...SPACING } })

  const root: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': spec.direction ?? 'RIGHT',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.edgeRouting': 'ORTHOGONAL',
      ...SPACING,
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.padding': '[top=40,left=40,bottom=40,right=40]',
    },
    children: [],
    edges: [],
  }
  for (const g of spec.groups) (g.parent ? elkGroup.get(g.parent)! : root).children!.push(elkGroup.get(g.id)!)
  for (const n of spec.nodes)
    (n.group ? elkGroup.get(n.group)! : root).children!.push({ id: n.id, width: NODE_W, height: NODE_H })
  // With INCLUDE_CHILDREN, all edges can live on the root.
  root.edges = spec.edges.map((e): ElkExtendedEdge => ({
    id: e.id, sources: [e.from], targets: [e.to],
    labels: e.label ? [{ id: `${e.id}:label`, text: e.label, ...labelSize(e.label), layoutOptions: { 'elk.edgeLabels.placement': 'CENTER' } }] : [],
  }))

  const out = await elk.layout(root)

  const nodes = new Map<string, Placed>()
  const groups = new Map<string, Placed>()
  const abs = new Map<string, { x: number; y: number }>()
  const groupIds = new Set(spec.groups.map((g) => g.id))
  const walk = (n: ElkNode, parent: string | undefined, ox: number, oy: number) => {
    for (const c of n.children ?? []) {
      const p: Placed = { id: c.id, x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0, parent }
      abs.set(c.id, { x: ox + p.x, y: oy + p.y })
      ;(groupIds.has(c.id) ? groups : nodes).set(c.id, p)
      walk(c, groupIds.has(c.id) ? c.id : parent, ox + p.x, oy + p.y)
    }
  }
  walk(out, undefined, 0, 0)

  // ELK edge coordinates are relative to the edge's container (lowest common ancestor).
  const routes = new Map<string, { points: Pt[]; label?: Pt }>()
  for (const e of out.edges ?? []) {
    const sec = e.sections?.[0]
    if (!sec) continue
    const container = (e as { container?: string }).container
    const o = container && container !== 'root' ? abs.get(container) ?? { x: 0, y: 0 } : { x: 0, y: 0 }
    const shift = (p: Pt) => ({ x: o.x + p.x, y: o.y + p.y })
    const lab = e.labels?.[0]
    routes.set(e.id, {
      points: [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint].map(shift),
      label: lab ? shift({ x: (lab.x ?? 0) + (lab.width ?? 0) / 2, y: (lab.y ?? 0) + (lab.height ?? 0) / 2 }) : undefined,
    })
  }
  return { nodes, groups, abs, routes }
}
