// Canvas ↔ studio server (same origin). The server owns state: on connect it sends the diagram to open; every change on the
// canvas (tutor shapes, the user's drawing, the step) is saved back, debounced. Tool calls from Claude arrive as RPCs.
import { atom, react, type Editor, type TLShape, type TLShapeId } from 'tldraw'
import type { DiagramSpec } from '../../shared/types'
import { applySpec, fitToFreeArea, maxStepOf, spec$, step$, type ApplyResult } from './apply'
import { SPEC_EDGE, type SpecEdgeShape } from './EdgeShape'
import { ICON_NODE, type IconNodeShape } from './IconNodeShape'

type CanvasState = { step: number; document: { store: Record<string, unknown>; schema: unknown } }
type Diagram = { id: string; spec: DiagramSpec; canvas: CanvasState | null }
export type Status = 'connected' | 'offline'
export const diagrams$ = atom<{ id: string; title: string }[]>('diagrams', [])
export const currentId$ = atom<string>('currentId', '')
export type Mode = 'free' | 'learn' | 'design' | 'mock'
export type Session = { mode: Mode; problem?: string; stage?: string; scenario?: string; startedAt?: string; hints: number }
export type ProblemInfo = { id: string; title: string; level: string; unit: string; minutes: number }
/** The learning session (mode, problem, stage, hints) as the server holds it, and the problems it knows. */
export const session$ = atom<{ session: Session; problems: ProblemInfo[]; floor: string; error?: string }>('session', { session: { mode: 'free', hints: 0 }, problems: [], floor: 'worked' })

declare global { interface Window { studioReady?: boolean } }

export function connectStudio(editor: Editor, onStatus: (s: Status) => void) {
  let ws: WebSocket | null = null
  let stopped = false
  let lastSaved = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  let busy: Promise<unknown> = Promise.resolve() // serialise opens / applies so a save never mixes two diagrams

  const stateNow = (): CanvasState => ({ step: step$.get(), document: editor.getSnapshot().document as CanvasState['document'] })
  const saveNow = () => {
    clearTimeout(timer); timer = undefined
    const id = currentId$.get()
    if (!id || ws?.readyState !== 1) return
    const st = stateNow(), str = JSON.stringify(st)
    if (str === lastSaved) return // nothing changed (e.g. just loaded)
    lastSaved = str
    ws.send(JSON.stringify({ type: 'save', id, state: st }))
  }
  const scheduleSave = () => { clearTimeout(timer); timer = setTimeout(saveNow, 400) }
  const stopDoc = editor.store.listen(scheduleSave, { scope: 'document' })
  const stopStep = react('save step', () => { step$.get(); scheduleSave() })

  // Push what the user is looking at (diagram, step, selection) so every prompt to Claude carries it (UserPromptSubmit hook).
  let lastCtx = ''
  const pushContext = () => {
    const str = JSON.stringify(contextOf(editor))
    if (str === lastCtx || ws?.readyState !== 1) return
    lastCtx = str
    ws.send(`{"type":"context","context":${str}}`)
  }
  const stopCtx = react('push context', pushContext)

  async function open(d: Diagram): Promise<ApplyResult> {
    saveNow() // flush the diagram we are leaving
    currentId$.set(d.id)
    let r: ApplyResult
    if (d.canvas) {
      editor.loadSnapshot({ document: d.canvas.document } as Parameters<Editor['loadSnapshot']>[0])
      spec$.set(d.spec)
      step$.set(Math.min(Math.max(d.canvas.step, 1), maxStepOf(d.spec)))
      lastSaved = JSON.stringify(stateNow())
      r = await applySpec(editor, d.spec) // reconcile with the spec (a no-op when they agree; nothing moves)
      fitToFreeArea(editor)
    } else {
      editor.run(() => editor.deleteShapes(editor.getCurrentPageShapes().map((s) => s.id)))
      lastSaved = ''
      r = await applySpec(editor, d.spec)
    }
    if (!r.ok) console.error('spec is invalid', r.errors)
    saveNow()
    window.studioReady = true
    return r
  }

  const connect = () => {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/canvas`)
    ws.onopen = () => { onStatus('connected'); lastCtx = ''; pushContext() }
    ws.onclose = () => { onStatus('offline'); if (!stopped) setTimeout(connect, 2000) }
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data as string)
      if (msg.type === 'session') { session$.set({ session: msg.session, problems: msg.problems, floor: msg.floor }); return }
      if (msg.type === 'error') { session$.set({ ...session$.get(), error: msg.error }); return }
      if (msg.type === 'open') {
        diagrams$.set(msg.list)
        if (msg.diagram) busy = busy.then(() => open(msg.diagram))
        return
      }
      if (msg.rpc) {
        busy = busy.then(async () => {
          let reply: Record<string, unknown>
          try { reply = await handle(editor, msg, open) } catch (e) { reply = { ok: false, error: String(e) } }
          saveNow()
          ws?.send(JSON.stringify({ reply: msg.rpc, ...reply }))
        })
      }
    }
  }
  connect()
  return {
    openRequest: (id: string) => { saveNow(); ws?.send(JSON.stringify({ type: 'open_request', id })) },
    modeRequest: (mode: Mode, problem?: string) => { saveNow(); ws?.send(JSON.stringify({ type: 'mode_request', mode, problem })) },
    stop: () => { stopped = true; saveNow(); stopDoc(); stopStep(); stopCtx(); ws?.close() },
  }
}

async function handle(editor: Editor, msg: { type: string; spec?: DiagramSpec; canvas?: CanvasState | null; ids?: string[]; n?: number }, open: (d: Diagram) => Promise<ApplyResult>) {
  switch (msg.type) {
    case 'apply_diagram': {
      const spec = msg.spec!
      if (!diagramsHave(spec.id)) diagrams$.set([...diagrams$.get(), { id: spec.id, title: spec.title }])
      // A different diagram: switching to it (its saved canvas, or blank) applies the new spec on the way in.
      if (spec.id !== currentId$.get()) return open({ id: spec.id, spec, canvas: msg.canvas ?? null })
      return applySpec(editor, spec)
    }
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
const diagramsHave = (id: string) => diagrams$.get().some((d) => d.id === id)

const meta = (s: TLShape) => s.meta as { specId?: string; elementId?: string }
const idOf = (s: TLShape) => meta(s).elementId ?? s.id

/** A selected shape as Claude and the Ask chips see it: element id, label, kind. */
export function describe(s: TLShape): { id: string; label?: string; kind: string } {
  const p = s.props as { label?: string; name?: string; kind?: string }
  const label = (s.type === ICON_NODE || s.type === SPEC_EDGE ? p.label : s.type === 'frame' ? p.name : extractText(s)) || undefined
  return { id: idOf(s), label, kind: s.type === ICON_NODE ? p.kind! : s.type === SPEC_EDGE ? 'edge' : s.type }
}
export function contextOf(editor: Editor) {
  const spec = spec$.get(), step = step$.get()
  return { diagram: currentId$.get() || undefined, title: spec.title, step, maxStep: maxStepOf(spec), stepTitle: spec.steps.find((s) => s.n === step)?.title,
    selected: editor.getSelectedShapes().map(describe) }
}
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
        const end = (id: string) => { const t = byId.get(id as TLShapeId); return t ? idOf(t) : null }
        return { id: idOf(s), from: end(p.fromId), to: end(p.toId), label: p.label || undefined, async: p.dashed || undefined, source: 'tutor', visible: visible(s) }
      }),
      ...shapes.filter((s) => s.type === 'arrow').map((s) => {
        const b = editor.getBindingsFromShape(s.id, 'arrow')
        const end = (t: string) => { const x = b.find((y) => (y.props as { terminal: string }).terminal === t); const to = x && byId.get(x.toId); return to ? idOf(to) : null }
        return { id: idOf(s), from: end('start'), to: end('end'), source: source(s), visible: visible(s), unbound: !end('start') || !end('end') || undefined }
      }),
    ],
    other: shapes.filter((s) => !['frame', ICON_NODE, SPEC_EDGE, 'arrow'].includes(s.type)).map((s) => ({ id: s.id, type: s.type, text: extractText(s), source: source(s) })),
    selection: editor.getSelectedShapes().map(idOf),
  }
}
function extractText(s: TLShape): string | undefined {
  const rt = (s.props as { richText?: unknown }).richText
  if (!rt) return undefined
  const walk = (n: unknown): string => { const o = n as { text?: string; content?: unknown[] }; return (o.text ?? '') + (o.content ?? []).map(walk).join(' ') }
  return walk(rt).trim() || undefined
}
