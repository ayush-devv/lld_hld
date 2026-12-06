// Custom tldraw shape: an Eraser-style icon card (icon + label + tech). Arrows bind to it like any shape.
import { BaseBoxShapeUtil, HTMLContainer, T, type RecordProps, type TLShape } from 'tldraw'
import { CHROME, Icon, paletteOf } from './icons'
import { ICON_TYPES, type IconType } from '../../shared/types'

export const ICON_NODE = 'icon-node'

declare module 'tldraw' {
  interface TLGlobalShapePropsMap {
    [ICON_NODE]: { w: number; h: number; kind: IconType; label: string; tech: string }
  }
}
export type IconNodeShape = TLShape<typeof ICON_NODE>

export class IconNodeShapeUtil extends BaseBoxShapeUtil<IconNodeShape> {
  static override type = ICON_NODE
  static override props: RecordProps<IconNodeShape> = {
    w: T.number,
    h: T.number,
    kind: T.literalEnum(...ICON_TYPES),
    label: T.string,
    tech: T.string,
  }

  getDefaultProps(): IconNodeShape['props'] {
    return { w: 132, h: 104, kind: 'service', label: 'Service', tech: '' }
  }
  override canResize() { return false }
  override canEdit() { return false }

  component(shape: IconNodeShape) {
    const { w, h, kind, label, tech } = shape.props
    const dark = this.editor.user.getIsDarkMode() // reactive: the card re-renders when the theme flips
    const c = paletteOf(kind, dark), ui = dark ? CHROME.dark : CHROME.light
    return (
      <HTMLContainer>
        <div style={{
          width: w, height: h, boxSizing: 'border-box', borderRadius: 12,
          background: c.tint, border: dark ? `1.5px solid ${c.color}55` : `1px solid ${c.color}`,
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6,
          fontFamily: 'Inter, -apple-system, system-ui, sans-serif', pointerEvents: 'all',
          boxShadow: dark ? '0 1px 2px rgba(0,0,0,.4)' : '0 1px 2px rgba(0,0,0,.05)',
        }}>
          <div style={{ width: 44, height: 44, borderRadius: 10, background: dark ? `${c.color}1a` : 'transparent', display: 'grid', placeItems: 'center' }}>
            <Icon type={kind} color={c.color} />
          </div>
          <div style={{ color: ui.text, fontSize: 13, fontWeight: dark ? 600 : 500, textAlign: 'center', lineHeight: 1.15, padding: '0 6px' }}>{label}</div>
          {tech && <div style={{ color: ui.muted, fontSize: 10.5, textAlign: 'center', lineHeight: 1.1, padding: '0 6px' }}>{tech}</div>}
        </div>
      </HTMLContainer>
    )
  }

  getIndicatorPath(shape: IconNodeShape) {
    const p = new Path2D()
    p.roundRect(0, 0, shape.props.w, shape.props.h, 12)
    return p
  }
}
