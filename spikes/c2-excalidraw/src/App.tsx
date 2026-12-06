// Spike c2: the SAME L1 spec + ELK layout as spike c, rendered with Excalidraw in its clean mode
// (roughness 0, Nunito font, Excalidraw's own palette) for a side-by-side look test. ?theme=dark for dark mode.
import { Excalidraw, convertToExcalidrawElements } from '@excalidraw/excalidraw'
import '@excalidraw/excalidraw/index.css'
import { renderToStaticMarkup } from 'react-dom/server'
import { Icon, CATEGORY } from '../../c-canvas/src/icons'
import { layoutSpec } from '../../c-canvas/src/layout'
import { L1_MASTER } from '../../c-canvas/src/spec/l1-master'
import type { DiagramSpec, IconType } from '../../c-canvas/src/spec/types'

// Excalidraw palette (open-color): stroke + light fill per category. Dark mode inverts these on screen.
const PAL: Record<IconType, [string, string]> = {
  client: ['#495057', '#f1f3f5'], mobile: ['#495057', '#f1f3f5'], external: ['#495057', '#f8f9fa'],
  dns: ['#6741d9', '#f3f0ff'], cdn: ['#6741d9', '#f3f0ff'],
  lb: ['#1971c2', '#e7f5ff'], gateway: ['#1971c2', '#e7f5ff'],
  service: ['#2f9e44', '#ebfbee'], server: ['#2f9e44', '#ebfbee'], worker: ['#2f9e44', '#ebfbee'],
  database: ['#e8590c', '#fff4e6'], replica: ['#e8590c', '#fff4e6'], search: ['#e8590c', '#fff4e6'],
  cache: ['#e03131', '#fff5f5'], queue: ['#c2255c', '#fff0f6'], blob: ['#f08c00', '#fff9db'],
}
const NUNITO = 6
const theme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light'

declare global { interface Window { excalidrawAPI?: any; c2Ready?: boolean } }

const iconFile = (t: IconType) => {
  const svg = renderToStaticMarkup(<Icon type={t} size={28} />).replace(`stroke="${CATEGORY[t].color}"`, `stroke="${PAL[t][0]}"`)
  return { id: `icon-${t}`, mimeType: 'image/svg+xml', dataURL: `data:image/svg+xml;base64,${btoa(svg)}`, created: Date.now() }
}

async function build(full: DiagramSpec) {
  const L = await layoutSpec(full) // layout of the whole lesson (same positions as spike c)
  // Show the final step, like spike c's step-5 shot: drop elements retired by `until`.
  const last = Math.max(...full.steps.map((s) => s.n))
  const shown = (x: { step: number; until?: number | null }) => x.step <= last && (x.until == null || last < x.until)
  const spec = { ...full, nodes: full.nodes.filter(shown), edges: full.edges.filter(shown) }
  // Measure text only after Nunito has loaded, or widths come from the fallback font and labels get clipped.
  await Promise.all([document.fonts.load(`15px Nunito`), document.fonts.load(`11px Nunito`), document.fonts.load(`16px Nunito`)])
  await document.fonts.ready
  const base = { roughness: 0, strokeWidth: 1, fillStyle: 'solid' as const }
  const sk: any[] = []
  const depth = (id: string): number => { const g = spec.groups.find((x) => x.id === id); return g?.parent ? 1 + depth(g.parent) : 0 }
  for (const g of [...spec.groups].sort((a, b) => depth(a.id) - depth(b.id))) {
    const a = L.abs.get(g.id)!, p = L.groups.get(g.id)!
    // Excalidraw frames can't nest, so groups are rounded rectangles + a label.
    sk.push({ ...base, type: 'rectangle', id: `g:${g.id}`, x: a.x, y: a.y, width: p.w, height: p.h, strokeColor: '#ced4da', backgroundColor: 'transparent', roundness: { type: 3 } })
    sk.push({ type: 'text', id: `gl:${g.id}`, x: a.x + 14, y: a.y + 12, text: g.label, fontSize: 16, fontFamily: NUNITO, strokeColor: '#495057' })
  }
  for (const e of spec.edges) {
    const r = L.routes.get(e.id)!, p0 = r.points[0]
    sk.push({ ...base, type: 'arrow', id: `e:${e.id}`, x: p0.x, y: p0.y, points: r.points.map((p) => [p.x - p0.x, p.y - p0.y]),
      strokeColor: '#868e96', strokeStyle: e.async ? 'dashed' : 'solid', roundness: null, endArrowhead: 'triangle', startArrowhead: null,
      label: e.label ? { text: e.label, fontSize: 12, fontFamily: NUNITO, strokeColor: '#495057' } : undefined })
  }
  for (const n of spec.nodes) {
    const a = L.abs.get(n.id)!, p = L.nodes.get(n.id)!, [stroke, fill] = PAL[n.type]
    sk.push({ ...base, type: 'rectangle', id: `n:${n.id}`, x: a.x, y: a.y, width: p.w, height: p.h, strokeColor: stroke, backgroundColor: fill, roundness: { type: 3 } })
    sk.push({ type: 'image', id: `i:${n.id}`, fileId: `icon-${n.type}`, x: a.x + p.w / 2 - 14, y: a.y + 18, width: 28, height: 28, status: 'saved', scale: [1, 1] })
    sk.push({ type: 'text', id: `t:${n.id}`, x: a.x, y: a.y + 56, text: n.label, fontSize: 15, fontFamily: NUNITO, strokeColor: '#212529' })
    if (n.tech) sk.push({ type: 'text', id: `s:${n.id}`, x: a.x, y: a.y + 77, text: n.tech, fontSize: 11, fontFamily: NUNITO, strokeColor: '#868e96' })
  }
  // Centre the card texts (text x is its left edge; the width is known only after measuring).
  const centre = new Map(spec.nodes.map((n) => [n.id, L.abs.get(n.id)!.x + L.nodes.get(n.id)!.w / 2]))
  const els = convertToExcalidrawElements(sk, { regenerateIds: false }).map((el: any) => {
    const m = /^[ts]:(.*)$/.exec(el.id)
    return m ? { ...el, x: centre.get(m[1])! - el.width / 2 } : el
  })
  return { els, files: [...new Set(spec.nodes.map((n) => n.type))].map(iconFile) }
}

export function App() {
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <Excalidraw theme={theme} initialData={{ appState: { viewBackgroundColor: '#ffffff', currentItemFontFamily: NUNITO, currentItemRoughness: 0 } }}
        excalidrawAPI={(api) => {
          window.excalidrawAPI = api
          void build(L1_MASTER).then(({ els, files }) => {
            api.addFiles(files as any)
            api.updateScene({ elements: els })
            setTimeout(() => { api.scrollToContent(undefined, { fitToContent: true, animate: false }); window.c2Ready = true }, 300)
          })
        }} />
    </div>
  )
}
