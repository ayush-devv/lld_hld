import { useState } from 'react'
import { createShapeId, getArrowInfo, Tldraw, useValue, type Editor, type TLShape } from 'tldraw'
import { applySpec, fitToFreeArea, maxStepOf, report$, spec$, step$ } from './apply'
import { registerEdgeRerouting, SpecEdgeShapeUtil } from './EdgeShape'
import { ICON_NODE, IconNodeShapeUtil } from './IconNodeShape'
import { CHROME, Icon, paletteOf } from './icons'
import { ICON_TYPES, type IconType } from './spec/types'
import { connectStudio } from './studioLink'

// Reveal by step: tldraw re-evaluates this reactively when step$ changes. Nothing moves.
function visibility(shape: TLShape) {
  const m = shape.meta as { step?: number; until?: number | null }
  if (m.step === undefined) return 'inherit' as const // user-drawn shapes always visible
  const s = step$.get()
  return m.step > s || (m.until != null && s >= m.until) ? ('hidden' as const) : ('inherit' as const)
}

declare global { interface Window { editor?: Editor; spikeReport?: unknown } }

export function App() {
  const [editor, setEditor] = useState<Editor | null>(null)

  const [link, setLink] = useState<'connected' | 'offline' | 'off'>('offline')
  const dark = useValue('dark', () => editor?.user.getIsDarkMode() ?? false, [editor])

  const onMount = async (editor: Editor) => {
    window.editor = editor
    ;(window as any).getArrowInfo = getArrowInfo // verifier uses it to count edge-through-node crossings
    ;(window as any).fit = () => fitToFreeArea(editor) // verifier: the app's own overlay-aware fit
    // Light by default (user's pick, 7 Dec); ?theme=dark for dark. tldraw's menu toggle flips everything live.
    editor.user.updateUserPreferences({ colorScheme: new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light' })
    setEditor(editor)
    registerEdgeRerouting(editor) // before the early return, so edges still follow drags after a reload
    connectStudio(editor, setLink) // spike d: Claude's MCP tool calls arrive here
    if (editor.getCurrentPageShapes().length) return
    const r = await applySpec(editor, spec$.get())
    if (!r.ok) { report$.set(`spec errors:\n${r.errors.map((e) => `${e.code} @ ${e.path}: ${e.message}`).join('\n')}`); return }
    window.spikeReport = r.report
  }

  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <Tldraw shapeUtils={[IconNodeShapeUtil, SpecEdgeShapeUtil]} getShapeVisibility={visibility} onMount={(e) => { void onMount(e) }} />
      <StepPanel link={link} dark={dark} />
      {editor && <IconPalette editor={editor} dark={dark} />}
    </div>
  )
}

// The Claude-link status lives in the panel header (a corner badge collided with tldraw's license badge).
function StepPanel({ link, dark }: { link: 'connected' | 'offline' | 'off'; dark: boolean }) {
  const ui = dark ? CHROME.dark : CHROME.light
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
        <b>{spec.title}</b>
        <span data-testid="studio-link" title="Connection to the studio server (Claude's canvas tools)" style={{ marginLeft: 'auto', fontSize: 11,
          color: link === 'connected' ? (dark ? '#4ade80' : '#2f9e44') : ui.muted }}>● Claude link: {link}</span>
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
