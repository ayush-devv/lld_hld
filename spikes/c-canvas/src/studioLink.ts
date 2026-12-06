// WebSocket link to the studio server (spike d). Answers tool calls from Claude: apply_diagram, get_canvas, highlight, reveal_step.
import type { Editor, TLShape, TLShapeId } from 'tldraw'
import { applySpec, fitToFreeArea, maxStepOf, spec$, step$ } from './apply'
import { SPEC_EDGE, type SpecEdgeShape } from './EdgeShape'
import { ICON_NODE, type IconNodeShape } from './IconNodeShape'
import type { DiagramSpec } from './spec/types'

// ?studio=<port> picks the studio server (tests use their own), ?link=off disables the link (visual verifier).
const params = new URLSearchParams(location.search)
const port = Number(params.get('studio') ?? 4318)
const URL = `ws://127.0.0.1:${Number.isInteger(port) && port > 0 && port < 65536 ? port : 4318}/canvas`
export const LINK_OFF = params.get('link') === 'off'
type Status = 'connected' | 'offline' | 'off'

export function connectStudio(editor: Editor, onStatus: (s: Status) => void) {
  if (LINK_OFF) { onStatus('off'); return () => {} }
  let ws: WebSocket | null = null
  let stopped = false
  const open = () => {
    ws = new WebSocket(URL)
    ws.onopen = () => onStatus('connected')
    ws.onclose = () => { onStatus('offline'); if (!stopped) setTimeout(open, 2000) }
    ws.onmessage = async (ev) => {
      const msg = JSON.parse(ev.data as string)
      let reply: Record<string, unknown>
      try { reply = await handle(editor, msg) } catch (e) { reply = { ok: false, error: String(e) } }
      ws?.send(JSON.stringify({ id: msg.id, ...reply }))
    }
  }
  open()
  return () => { stopped = true; ws?.close() }
}

async function handle(editor: Editor, msg: { type: string; spec?: DiagramSpec; ids?: string[]; n?: number }) {
  switch (msg.type) {
    case 'apply_diagram': return applySpec(editor, msg.spec!)
    case 'get_canvas': return { ok: true, graph: graph(editor) }
    case 'highlight': {
      const found = msg.ids!.map((id) => [id, resolveId(editor, id)] as const)
      const ids = found.map(([, s]) => s).filter(Boolean) as TLShapeId[]
      if (!ids.length) return { ok: false, error: `none of ${msg.ids!.join(', ')} are on the canvas` }
      editor.select(...ids)
      fitToFreeArea(editor, editor.getSelectionPageBounds() ?? undefined, { ms: 300 })
      return { ok: true, highlighted: found.filter(([, s]) => s).map(([id]) => id), missing: found.filter(([, s]) => !s).map(([id]) => id) }
    }
    case 'reveal_step': {
      const max = maxStepOf(spec$.get())
      if (!msg.n || msg.n > max) return { ok: false, error: `step must be 1..${max}` }
      step$.set(msg.n)
      return { ok: true, step: msg.n, title: spec$.get().steps.find((s) => s.n === msg.n)?.title }
    }
    default: return { ok: false, error: `unknown message ${msg.type}` }
  }
}

const meta = (s: TLShape) => s.meta as { specId?: string; elementId?: string }
const idOf = (s: TLShape) => meta(s).elementId ?? s.id

function resolveId(editor: Editor, id: string): TLShapeId | undefined {
  return editor.getCurrentPageShapes().find((s) => idOf(s) === id || s.id === id)?.id
}

// Semantic graph Claude reads: no coordinates, just what's there and how it's connected (incl. the user's own drawing).
function graph(editor: Editor) {
  const shapes = editor.getCurrentPageShapes()
  const byId = new Map(shapes.map((s) => [s.id, s]))
  const frameOf = (s: TLShape) => { const p = byId.get(s.parentId as TLShapeId); return p?.type === 'frame' ? (p.props as { name: string }).name : undefined }
  const source = (s: TLShape) => (meta(s).specId ? 'tutor' : 'user')
  const visible = (s: TLShape) => !editor.isShapeHidden(s)
  const spec = spec$.get()
  return {
    diagram: { id: spec.id, title: spec.title, step: step$.get(), maxStep: maxStepOf(spec), stepTitle: spec.steps.find((s) => s.n === step$.get())?.title },
    nodes: shapes.filter((s) => s.type === ICON_NODE).map((s) => {
      const p = (s as IconNodeShape).props
      return { id: idOf(s), kind: p.kind, label: p.label, tech: p.tech || undefined, frame: frameOf(s), source: source(s), visible: visible(s) }
    }),
    frames: shapes.filter((s) => s.type === 'frame').map((s) => ({ id: idOf(s), label: (s.props as { name: string }).name, parent: frameOf(s), source: source(s) })),
    edges: [
      ...shapes.filter((s) => s.type === SPEC_EDGE).map((s) => {
        const p = (s as SpecEdgeShape).props
        return { id: idOf(s), from: idOf(byId.get(p.fromId as TLShapeId)!), to: idOf(byId.get(p.toId as TLShapeId)!), label: p.label || undefined, async: p.dashed || undefined, source: 'tutor', visible: visible(s) }
      }),
      ...shapes.filter((s) => s.type === 'arrow').map((s) => {
        const b = editor.getBindingsFromShape(s.id, 'arrow')
        const end = (t: string) => { const x = b.find((y) => (y.props as { terminal: string }).terminal === t); return x ? idOf(byId.get(x.toId)!) : null }
        return { id: idOf(s), from: end('start'), to: end('end'), source: source(s), visible: visible(s), unbound: !end('start') || !end('end') || undefined }
      }),
    ],
    other: shapes.filter((s) => !['frame', ICON_NODE, SPEC_EDGE, 'arrow'].includes(s.type)).map((s) => ({
      id: s.id, type: s.type, text: extractText(s), source: source(s),
    })),
    selection: editor.getSelectedShapes().map(idOf),
  }
}

function extractText(s: TLShape): string | undefined {
  const rt = (s.props as { richText?: unknown }).richText
  if (!rt) return undefined
  const walk = (n: unknown): string => {
    const o = n as { text?: string; content?: unknown[] }
    return (o.text ?? '') + (o.content ?? []).map(walk).join(' ')
  }
  return walk(rt).trim() || undefined
}
