// Apply a spec to the canvas: validate → ELK layout → replace previous shapes of that spec → self-check per step.
import { atom, type Box as TLBox, type Editor } from 'tldraw'
import { edgeCrossings } from './check'
import { layoutSpec } from './layout'
import { renderSpec } from './render'
import { L1_MASTER } from './spec/l1-master'
import type { DiagramSpec } from './spec/types'
import { findOverlaps, validateSpec, type SpecError } from './spec/validate'

export const spec$ = atom<DiagramSpec>('spec', L1_MASTER)
export const maxStepOf = (s: DiagramSpec) => Math.max(...s.steps.map((x) => x.n))
export const step$ = atom('step', maxStepOf(L1_MASTER))
export const report$ = atom<string>('report', 'laying out…') // stats line in the step panel, always for the current spec

export interface ApplyReport { nodes: number; edges: number; groups: number; elkMs: number; overlaps: string[]; crossingsByStep: Record<number, string[]> }
export type ApplyResult = { ok: true; report: ApplyReport } | { ok: false; errors: SpecError[] }

// Zoom to fit, but only into the part of the screen overlays leave free (palette left, step panel bottom, tldraw style panel right).
export function fitToFreeArea(editor: Editor, bounds: TLBox | undefined = editor.getCurrentPageBounds(), opts: { maxZoom?: number; ms?: number } = {}) {
  if (!bounds) return
  const vp = editor.getViewportScreenBounds()
  const pal = document.querySelector('[data-testid=palette]')?.getBoundingClientRect()
  const panel = document.querySelector('[data-testid=step-panel]')?.getBoundingClientRect()
  const style = document.querySelector('.tlui-style-panel')?.getBoundingClientRect() // tldraw's style panel, top right
  const left = (pal ? pal.right - vp.x : 116) + 24, top = 64, right = (style && style.width ? vp.x + vp.w - style.left : 0) + 24
  const bottom = (panel ? vp.y + vp.h - panel.top : 170) + 16
  const aw = vp.w - left - right, ah = vp.h - top - bottom
  if (aw < 200 || ah < 150) { editor.zoomToBounds(bounds, { animation: { duration: opts.ms ?? 0 } }); return } // tiny window
  const z = Math.min(aw / Math.max(bounds.w, 1), ah / Math.max(bounds.h, 1), opts.maxZoom ?? 1)
  // tldraw: screen = (page + camera) * z, relative to the viewport
  editor.setCamera({ x: (left + aw / 2) / z - (bounds.x + bounds.w / 2), y: (top + ah / 2) / z - (bounds.y + bounds.h / 2), z },
    { animation: { duration: opts.ms ?? 0 } })
}

export async function applySpec(editor: Editor, spec: DiagramSpec): Promise<ApplyResult> {
  const errors = validateSpec(spec)
  if (errors.length) return { ok: false, errors } // canvas untouched; report$ keeps describing what is drawn
  const t0 = performance.now()
  const layout = await layoutSpec(spec)
  const elkMs = Math.round(performance.now() - t0)
  editor.run(() => {
    // Replace: drop shapes from any previously applied spec (one lesson diagram at a time in this spike).
    const old = editor.getCurrentPageShapes().filter((s) => (s.meta as { specId?: string }).specId)
    editor.deleteShapes(old.map((s) => s.id))
    renderSpec(editor, spec, layout)
  })
  spec$.set(spec)
  const boxes = spec.nodes.map((n) => ({ id: n.id, ...layout.abs.get(n.id)!, w: layout.nodes.get(n.id)!.w, h: layout.nodes.get(n.id)!.h }))
  const crossingsByStep: Record<number, string[]> = {}
  for (const s of spec.steps) { step$.set(s.n); const c = edgeCrossings(editor); if (c.length) crossingsByStep[s.n] = c }
  step$.set(maxStepOf(spec))
  fitToFreeArea(editor)
  const overlaps = findOverlaps(boxes)
  const nCross = Object.values(crossingsByStep).flat().length
  report$.set(`${spec.nodes.length} nodes · ${spec.edges.length} edges · ${spec.groups.length} groups · ELK ${elkMs} ms · overlaps: ${overlaps.length || 'none'} · crossings: ${nCross || 'none'}`)
  return { ok: true, report: { nodes: spec.nodes.length, edges: spec.edges.length, groups: spec.groups.length, elkMs, overlaps: findOverlaps(boxes), crossingsByStep } }
}
