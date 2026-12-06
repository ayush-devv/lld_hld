// Diagram spec: what Claude writes. Semantic only — no coordinates, ever.
// Modelled on Eraser's DSL: stable ids, icon types, nested groups, edge labels, sync/async, step tags.

export const ICON_TYPES = [
  'client', 'mobile', 'dns', 'cdn', 'lb', 'gateway', 'service', 'server', 'database', 'replica',
  'cache', 'queue', 'worker', 'blob', 'search', 'external',
] as const
export type IconType = (typeof ICON_TYPES)[number]

export interface SpecNode {
  id: string
  type: IconType
  label: string
  tech?: string // e.g. "Redis", "PostgreSQL"
  group?: string // id of the group it sits in
  step: number // first step at which it appears
  until?: number // hidden from this step on (lets a diagram evolve, e.g. direct edge replaced by LB)
}

export interface SpecGroup {
  id: string
  label: string
  parent?: string // nested groups (e.g. region → tier)
}

export interface SpecEdge {
  id: string
  from: string
  to: string
  label?: string
  async?: boolean // dashed
  step: number
  until?: number
}

export interface DiagramSpec {
  id: string
  title: string
  direction?: 'RIGHT' | 'DOWN'
  steps: { n: number; title: string }[]
  groups: SpecGroup[]
  nodes: SpecNode[]
  edges: SpecEdge[]
}
