import { useState } from 'react'
import { createShapeId, getArrowInfo, Tldraw, useValue, type Editor, type TLShape } from 'tldraw'
import { applySpec, maxStepOf, report$, spec$, step$ } from './apply'
import { registerEdgeRerouting, SpecEdgeShapeUtil } from './EdgeShape'
import { ICON_NODE, IconNodeShapeUtil } from './IconNodeShape'
import { CATEGORY, Icon } from './icons'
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

  const onMount = async (editor: Editor) => {
    window.editor = editor
    ;(window as any).getArrowInfo = getArrowInfo // verifier uses it to count edge-through-node crossings
    editor.user.updateUserPreferences({ colorScheme: 'dark' })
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
      <StepPanel link={link} />
      {editor && <IconPalette editor={editor} />}
    </div>
  )
}

// The Claude-link status lives in the panel header (a corner badge collided with tldraw's license badge).
function StepPanel({ link }: { link: 'connected' | 'offline' | 'off' }) {
  const report = useValue('report', () => report$.get(), [])
  const step = useValue('step', () => step$.get(), [])
  const spec = useValue('spec', () => spec$.get(), [])
  const maxStep = maxStepOf(spec)
  const title = spec.steps.find((s) => s.n === step)?.title
  return (
    <div data-testid="step-panel" style={{
      position: 'absolute', left: '50%', bottom: 64, transform: 'translateX(-50%)', zIndex: 1000,
      background: '#1b1d22ee', color: '#e6e8ec', border: '1px solid #2c2f36', borderRadius: 12,
      padding: '10px 14px', font: '13px Inter, system-ui, sans-serif', minWidth: 460, pointerEvents: 'all',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <b>{spec.title}</b>
        <span data-testid="studio-link" title="Connection to the studio server (Claude's canvas tools)" style={{ marginLeft: 'auto', fontSize: 11,
          color: link === 'connected' ? '#4ade80' : '#8b93a1' }}>● Claude link: {link}</span>
        <span style={{ color: '#8b93a1' }}>step {step}/{maxStep}</span>
      </div>
      <input type="range" min={1} max={maxStep} value={step} onChange={(e) => step$.set(Number(e.target.value))}
        style={{ width: '100%', margin: '8px 0 4px' }} data-testid="step" />
      <div>{title}</div>
      <div style={{ color: '#8b93a1', fontSize: 11, marginTop: 4, whiteSpace: 'pre-wrap' }}>{report}</div>
    </div>
  )
}

// "You draw" half: drop any icon card at the viewport centre, then connect cards with tldraw's arrow tool (A).
function IconPalette({ editor }: { editor: Editor }) {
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
      background: '#1b1d22ee', border: '1px solid #2c2f36', borderRadius: 12, padding: 8, pointerEvents: 'all',
    }}>
      {ICON_TYPES.map((k) => (
        <button key={k} title={k} data-icon={k} onClick={() => add(k)} style={{
          width: 40, height: 40, borderRadius: 8, border: '1px solid #2c2f36', background: CATEGORY[k].tint,
          display: 'grid', placeItems: 'center', cursor: 'pointer', padding: 0,
        }}><Icon type={k} size={22} /></button>
      ))}
    </div>
  )
}
