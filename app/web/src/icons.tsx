// Our own icon set: 24×24 stroke icons + a category colour per type (Eraser-like dark palette).
import type { ReactElement } from 'react'
import type { IconType } from '../../shared/types'

export const CATEGORY: Record<IconType, { color: string; tint: string }> = {
  client: { color: '#94a3b8', tint: '#1e2430' },
  mobile: { color: '#94a3b8', tint: '#1e2430' },
  dns: { color: '#a78bfa', tint: '#241e36' },
  cdn: { color: '#a78bfa', tint: '#241e36' },
  lb: { color: '#60a5fa', tint: '#1a2436' },
  gateway: { color: '#60a5fa', tint: '#1a2436' },
  service: { color: '#4ade80', tint: '#17291f' },
  server: { color: '#4ade80', tint: '#17291f' },
  worker: { color: '#4ade80', tint: '#17291f' },
  database: { color: '#fb923c', tint: '#2f2117' },
  replica: { color: '#fb923c', tint: '#2f2117' },
  search: { color: '#fb923c', tint: '#2f2117' },
  cache: { color: '#f87171', tint: '#301b1d' },
  queue: { color: '#f472b6', tint: '#2f1a28' },
  blob: { color: '#facc15', tint: '#2d2915' },
  external: { color: '#cbd5e1', tint: '#23262d' },
}

// Light theme: Excalidraw's open-color palette (stroke, fill). Picked by the user on 7 Dec ("the diff is just dark and light").
export const CATEGORY_LIGHT: Record<IconType, { color: string; tint: string }> = {
  client: { color: '#495057', tint: '#f1f3f5' }, mobile: { color: '#495057', tint: '#f1f3f5' }, external: { color: '#495057', tint: '#f8f9fa' },
  dns: { color: '#6741d9', tint: '#f3f0ff' }, cdn: { color: '#6741d9', tint: '#f3f0ff' },
  lb: { color: '#1971c2', tint: '#e7f5ff' }, gateway: { color: '#1971c2', tint: '#e7f5ff' },
  service: { color: '#2f9e44', tint: '#ebfbee' }, server: { color: '#2f9e44', tint: '#ebfbee' }, worker: { color: '#2f9e44', tint: '#ebfbee' },
  database: { color: '#e8590c', tint: '#fff4e6' }, replica: { color: '#e8590c', tint: '#fff4e6' }, search: { color: '#e8590c', tint: '#fff4e6' },
  cache: { color: '#e03131', tint: '#fff5f5' }, queue: { color: '#c2255c', tint: '#fff0f6' }, blob: { color: '#f08c00', tint: '#fff9db' },
}
export const paletteOf = (kind: IconType, dark: boolean) => (dark ? CATEGORY : CATEGORY_LIGHT)[kind]

// UI chrome colours per theme (panels, labels, edges).
export const CHROME = {
  dark: { panel: '#1b1d22ee', border: '#2c2f36', text: '#e6e8ec', muted: '#8b93a1', pill: '#16181d', pillText: '#c3c8d1' },
  light: { panel: '#ffffffee', border: '#dee2e6', text: '#212529', muted: '#868e96', pill: '#ffffff', pillText: '#495057' },
}

const P: Record<IconType, ReactElement> = {
  client: <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8M12 17v4" /></>,
  mobile: <><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M11 18h2" /></>,
  dns: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></>,
  cdn: <><path d="M7 18a4 4 0 0 1-.6-7.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z" /><path d="M9 14h6" /></>,
  lb: <><circle cx="12" cy="5" r="2.5" /><circle cx="5" cy="19" r="2.5" /><circle cx="12" cy="19" r="2.5" /><circle cx="19" cy="19" r="2.5" /><path d="M12 7.5v9M11 7l-5 9.5M13 7l5 9.5" /></>,
  gateway: <><path d="M4 21V9l8-6 8 6v12" /><path d="M9 21v-7h6v7" /><path d="M2 21h20" /></>,
  service: <><path d="M12 2l8.5 5v10L12 22l-8.5-5V7z" /><path d="M12 12l8.5-5M12 12v10M12 12L3.5 7" /></>,
  server: <><rect x="3" y="3" width="18" height="7" rx="1.5" /><rect x="3" y="14" width="18" height="7" rx="1.5" /><path d="M7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6" /></>,
  worker: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1" /></>,
  database: <><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5" /><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
  replica: <><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5" /><path d="M9 13l2 2 4-4" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.5-4.5" /></>,
  cache: <><path d="M13 2L4 14h7l-1 8 9-12h-7z" /></>,
  queue: <><rect x="2" y="7" width="5" height="10" rx="1" /><rect x="9.5" y="7" width="5" height="10" rx="1" /><rect x="17" y="7" width="5" height="10" rx="1" /></>,
  blob: <><path d="M3 7l9-4 9 4-9 4z" /><path d="M3 7v10l9 4 9-4V7M12 11v10" /></>,
  external: <><path d="M14 3h7v7M21 3l-9 9" /><path d="M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5" /></>,
}

export function Icon({ type, size = 30, color }: { type: IconType; size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color ?? CATEGORY[type].color}
      strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">{P[type]}</svg>
  )
}
