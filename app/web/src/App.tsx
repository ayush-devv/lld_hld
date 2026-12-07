import { useRef, useState } from 'react'
import { createShapeId, getArrowInfo, Tldraw, useValue, type Editor, type TLShape } from 'tldraw'
import { fitToFreeArea, maxStepOf, report$, spec$, step$ } from './apply'
import { registerEdgeRerouting, SpecEdgeShapeUtil } from './EdgeShape'
import { ICON_NODE, IconNodeShapeUtil } from './IconNodeShape'
import { CHROME, Icon, paletteOf } from './icons'
import { ICON_TYPES, type IconType } from '../../shared/types'
import { connectStudio, currentId$, diagrams$, type Status } from './link'
import { ClaudePanel } from './ClaudePanel'

const CLAUDE = new URLSearchParams(location.search).get('claude') !== 'off' // ?claude=off: canvas only (no Claude started)
const savedWidth = () => Math.min(Math.max(Number(localStorage.getItem('studio.panelWidth')) || Math.round(window.innerWidth * 0.4), 340), window.innerWidth - 400)

// Reveal by step: tldraw re-evaluates this reactively when step$ changes. Nothing moves.
function visibility(shape: TLShape) {
  const m = shape.meta as { step?: number; until?: number | null }
  if (m.step === undefined) return 'inherit' as const // user-drawn shapes always visible
  const s = step$.get()
  return m.step > s || (m.until != null && s >= m.until) ? ('hidden' as const) : ('inherit' as const)
}

declare global { interface Window { editor?: Editor } }

export function App() {
  const [editor, setEditor] = useState<Editor | null>(null)

  const [link, setLink] = useState<Status>('offline')
  const studio = useRef<ReturnType<typeof connectStudio> | null>(null)
  const dark = useValue('dark', () => editor?.user.getIsDarkMode() ?? false, [editor])
  const [width, setWidth] = useState(savedWidth)
  const [open, setOpen] = useState(() => localStorage.getItem('studio.panelOpen') !== '0')
  const togglePanel = (v: boolean) => { setOpen(v); localStorage.setItem('studio.panelOpen', v ? '1' : '0') }
  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault()
    const move = (ev: PointerEvent) => setWidth(Math.min(Math.max(window.innerWidth - ev.clientX, 340), window.innerWidth - 400))
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); setWidth((w) => { localStorage.setItem('studio.panelWidth', String(w)); return w }) }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  }
  const ui = dark ? CHROME.dark : CHROME.light

  const onMount = async (editor: Editor) => {
    window.editor = editor
    ;(window as any).getArrowInfo = getArrowInfo // verifier uses it to count edge-through-node crossings
    ;(window as any).fit = () => fitToFreeArea(editor) // verifier: the app's own overlay-aware fit
    // Light by default (tldraw's default; the user's pick, 7 Dec). tldraw's menu toggle flips everything live and is remembered;
    // ?theme=dark|light forces one.
    const forced = new URLSearchParams(location.search).get('theme')
    if (forced === 'dark' || forced === 'light') editor.user.updateUserPreferences({ colorScheme: forced })
    setEditor(editor)
    registerEdgeRerouting(editor)
    studio.current = connectStudio(editor, setLink) // the server sends the diagram to open; Claude's tool calls arrive here
  }

  return (
    // One screen: the canvas (left) and Claude (right), a draggable divider between them.
    <div style={{ position: 'fixed', inset: 0, display: 'flex' }}>
      <div data-testid="canvas-pane" style={{ position: 'relative', flex: 1, minWidth: 0 }}>
        <Tldraw shapeUtils={[IconNodeShapeUtil, SpecEdgeShapeUtil]} getShapeVisibility={visibility} onMount={(e) => { void onMount(e) }} />
        <StepPanel link={link} dark={dark} onOpen={(id) => studio.current?.openRequest(id)} />
        {editor && <IconPalette editor={editor} dark={dark} />}
        {CLAUDE && !open && (
          <button data-testid="claude-open" onClick={() => togglePanel(true)} title="Show Claude" style={{
            position: 'absolute', right: 0, top: '45%', zIndex: 1000, writingMode: 'vertical-rl', padding: '12px 6px', cursor: 'pointer',
            background: ui.panel, color: ui.text, border: `1px solid ${ui.border}`, borderRight: 0, borderRadius: '8px 0 0 8px', font: '12px Inter, system-ui, sans-serif',
          }}>⟨ Claude</button>
        )}
      </div>
      {CLAUDE && editor && open && <>
        <div data-testid="splitter" onPointerDown={startDrag} title="Drag to resize"
          style={{ width: 5, cursor: 'col-resize', background: ui.border, flex: 'none' }} />
        <div style={{ width, flex: 'none', minWidth: 0 }}>
          <ClaudePanel editor={editor} dark={dark} onCollapse={() => togglePanel(false)} onMode={(m, p) => studio.current?.modeRequest(m, p)} />
        </div>
      </>}
    </div>
  )
}

// The Claude-link status lives in the panel header (a corner badge collided with tldraw's license badge).
function StepPanel({ link, dark, onOpen }: { link: Status; dark: boolean; onOpen: (id: string) => void }) {
  const ui = dark ? CHROME.dark : CHROME.light
  const list = useValue('diagrams', () => diagrams$.get(), [])
  const current = useValue('current', () => currentId$.get(), [])
  const report = useValue('report', () => report$.get(), [])
  const step = useValue('step', () => step$.get(), [])
  const spec = useValue('spec', () => spec$.get(), [])
  const maxStep = maxStepOf(spec)
  const title = spec.steps.find((s) => s.n === step)?.title
  return (
    <div data-testid="step-panel" style={{
      position: 'absolute', left: '50%', bottom: 64, transform: 'translateX(-50%)', zIndex: 1000,
      background: ui.panel, color: ui.text, border: `1px solid ${ui.border}`, borderRadius: 12,
      padding: '10px 14px', font: '13px Inter, system-ui, sans-serif', minWidth: 460, pointerEvents: 'all',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <b style={{ whiteSpace: 'nowrap' }}>{spec.title}</b>
        {list.length > 1 && (
          <select data-testid="diagram-picker" value={current} onChange={(e) => onOpen(e.target.value)} title="Open another saved diagram"
            style={{ background: 'transparent', color: ui.muted, border: `1px solid ${ui.border}`, borderRadius: 6, font: 'inherit', fontSize: 11, padding: '1px 4px' }}>
            {list.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
          </select>
        )}
        <span data-testid="studio-link" title="Canvas link to the studio server (saving, and Claude's canvas tools)" style={{ marginLeft: 'auto', fontSize: 11,
          color: link === 'connected' ? (dark ? '#4ade80' : '#2f9e44') : ui.muted }}>● {link}</span>
        <span style={{ color: ui.muted }}>step {step}/{maxStep}</span>
      </div>
      <input type="range" min={1} max={maxStep} value={step} onChange={(e) => step$.set(Number(e.target.value))}
        style={{ width: '100%', margin: '8px 0 4px' }} data-testid="step" />
      <div>{title}</div>
      <div style={{ color: ui.muted, fontSize: 11, marginTop: 4, whiteSpace: 'pre-wrap' }}>{report}</div>
    </div>
  )
}

// "You draw" half: drop any icon card at the viewport centre, then connect cards with tldraw's arrow tool (A).
function IconPalette({ editor, dark }: { editor: Editor; dark: boolean }) {
  const ui = dark ? CHROME.dark : CHROME.light
  const add = (kind: IconType) => {
    const c = editor.getViewportPageBounds().center
    const label = kind[0].toUpperCase() + kind.slice(1)
    editor.markHistoryStoppingPoint('add icon')
    const id = createShapeId()
    editor.createShape({ id, type: ICON_NODE, x: c.x - 66, y: c.y - 52, props: { w: 132, h: 104, kind, label, tech: '' } })
    editor.select(id)
  }
  return (
    <div data-testid="palette" style={{
      position: 'absolute', left: 12, top: 72, zIndex: 1000, display: 'grid', gridTemplateColumns: 'repeat(2, 40px)', gap: 6,
      background: ui.panel, border: `1px solid ${ui.border}`, borderRadius: 12, padding: 8, pointerEvents: 'all',
    }}>
      {ICON_TYPES.map((k) => (
        <button key={k} title={k} data-icon={k} onClick={() => add(k)} style={{
          width: 40, height: 40, borderRadius: 8, border: `1px solid ${ui.border}`, background: paletteOf(k, dark).tint,
          display: 'grid', placeItems: 'center', cursor: 'pointer', padding: 0,
        }}><Icon type={k} size={22} color={paletteOf(k, dark).color} /></button>
      ))}
    </div>
  )
}
