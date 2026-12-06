// Obstacle-avoiding orthogonal router for edges after a user drag (ELK's route only fits the original layout).
// Grid = every inflated box edge, the port stubs and the midlines between them ("orthogonal visibility grid");
// Dijkstra over (grid point, arrival direction) with a penalty per bend. ~10k points for a lesson diagram: a few ms.
export type Pt = { x: number; y: number }
export type Box = { x: number; y: number; w: number; h: number }

const DIRS = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }] // R L D U
const OPP = [1, 0, 3, 2]
const BEND = 30

function ports(b: Box, m: number) {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2
  return [
    { port: { x: b.x + b.w, y: cy }, stub: { x: b.x + b.w + m, y: cy }, out: 0 },
    { port: { x: b.x, y: cy }, stub: { x: b.x - m, y: cy }, out: 1 },
    { port: { x: cx, y: b.y + b.h }, stub: { x: cx, y: b.y + b.h + m }, out: 2 },
    { port: { x: cx, y: b.y }, stub: { x: cx, y: b.y - m }, out: 3 },
  ]
}

const inside = (p: Pt, r: Box) => p.x > r.x + 1e-6 && p.x < r.x + r.w - 1e-6 && p.y > r.y + 1e-6 && p.y < r.y + r.h - 1e-6

/** Route from box a to box b around `obstacles` (should include a and b). Returns null if boxed in. */
export function routeAround(a: Box, b: Box, obstacles: Box[], m = 14): { points: Pt[]; labelAt: Pt } | null {
  const inf = obstacles.map((o) => ({ x: o.x - m, y: o.y - m, w: o.w + 2 * m, h: o.h + 2 * m }))
  const free = (p: Pt) => !inf.some((r) => inside(p, r))
  const pa = ports(a, m).filter((p) => free(p.stub)), pb = ports(b, m).filter((p) => free(p.stub))
  if (!pa.length || !pb.length) return null

  const axis = (vals: number[]) => {
    const u = [...new Set(vals.map((v) => Math.round(v * 2) / 2))].sort((p, q) => p - q)
    const out: number[] = []
    for (let i = 0; i < u.length; i++) { out.push(u[i]); if (i + 1 < u.length) out.push((u[i] + u[i + 1]) / 2) }
    return out
  }
  const all = [...inf, ...[...pa, ...pb].map((p) => ({ x: p.stub.x, y: p.stub.y, w: 0, h: 0 }))]
  const minX = Math.min(...all.map((r) => r.x)) - 2 * m, maxX = Math.max(...all.map((r) => r.x + r.w)) + 2 * m
  const minY = Math.min(...all.map((r) => r.y)) - 2 * m, maxY = Math.max(...all.map((r) => r.y + r.h)) + 2 * m
  const xs = axis([minX, maxX, ...inf.flatMap((r) => [r.x, r.x + r.w]), ...pa.map((p) => p.stub.x), ...pb.map((p) => p.stub.x)])
  const ys = axis([minY, maxY, ...inf.flatMap((r) => [r.y, r.y + r.h]), ...pa.map((p) => p.stub.y), ...pb.map((p) => p.stub.y)])
  const W = xs.length, H = ys.length, N = W * H
  const blocked = new Uint8Array(N)
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (!free({ x: xs[i], y: ys[j] })) blocked[j * W + i] = 1
  // A step between neighbouring grid points is blocked if its midpoint is inside an inflated box.
  const stepOk = (i: number, j: number, d: number) => {
    const ni = i + DIRS[d].x, nj = j + DIRS[d].y
    if (ni < 0 || nj < 0 || ni >= W || nj >= H || blocked[nj * W + ni]) return -1
    return free({ x: (xs[i] + xs[ni]) / 2, y: (ys[j] + ys[nj]) / 2 }) ? nj * W + ni : -1
  }
  const idx = (p: Pt) => { const i = xs.indexOf(Math.round(p.x * 2) / 2), j = ys.indexOf(Math.round(p.y * 2) / 2); return i < 0 || j < 0 ? -1 : j * W + i }

  // Dijkstra over states s = cell*4 + arrivalDir, binary heap.
  const dist = new Float64Array(N * 4).fill(Infinity), prev = new Int32Array(N * 4).fill(-1)
  const heap: [number, number][] = []
  const push = (c: number, s: number) => {
    heap.push([c, s]); let k = heap.length - 1
    while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p }
  }
  const pop = () => {
    const top = heap[0], last = heap.pop()!
    if (heap.length) {
      heap[0] = last; let k = 0
      for (;;) { const l = 2 * k + 1, r = l + 1; let s = k
        if (l < heap.length && heap[l][0] < heap[s][0]) s = l
        if (r < heap.length && heap[r][0] < heap[s][0]) s = r
        if (s === k) break; [heap[s], heap[k]] = [heap[k], heap[s]]; k = s }
    }
    return top
  }
  const startOf = new Map<number, (typeof pa)[number]>()
  for (const p of pa) { const c = idx(p.stub); if (c < 0) continue; const s = c * 4 + p.out; dist[s] = 0; startOf.set(s, p); push(0, s) }
  const goal = new Map<number, (typeof pb)[number]>()
  for (const p of pb) { const c = idx(p.stub); if (c >= 0) goal.set(c, p) }
  let best = Infinity, bestState = -1
  while (heap.length) {
    const [c, s] = pop()
    if (c > dist[s] || c >= best) continue
    const cell = s >> 2, d = s & 3, i = cell % W, j = (cell / W) | 0
    const g = goal.get(cell)
    if (g) { const total = c + (d === OPP[g.out] ? 0 : BEND); if (total < best) { best = total; bestState = s } }
    for (let nd = 0; nd < 4; nd++) {
      if (nd === OPP[d]) continue
      const n = stepOk(i, j, nd)
      if (n < 0) continue
      const nc = c + Math.abs(xs[n % W] - xs[i]) + Math.abs(ys[(n / W) | 0] - ys[j]) + (nd === d ? 0 : BEND)
      const ns = n * 4 + nd
      if (nc < dist[ns]) { dist[ns] = nc; prev[ns] = s; push(nc, ns) }
    }
  }
  if (bestState < 0) return null

  const cells: Pt[] = []
  let s = bestState
  for (; prev[s] >= 0; s = prev[s]) cells.push({ x: xs[(s >> 2) % W], y: ys[((s >> 2) / W) | 0] })
  cells.push({ x: xs[(s >> 2) % W], y: ys[((s >> 2) / W) | 0] })
  cells.reverse()
  const raw = [startOf.get(s)!.port, ...cells, goal.get(bestState >> 2)!.port]
  const pts = raw.filter((p, k) => {
    if (k === 0 || k === raw.length - 1) return true
    const a = raw[k - 1], b = raw[k + 1]
    return !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y)) // drop collinear points
  })
  let li = 0, ll = -1
  for (let k = 0; k < pts.length - 1; k++) { const l = Math.abs(pts[k + 1].x - pts[k].x) + Math.abs(pts[k + 1].y - pts[k].y); if (l > ll) { ll = l; li = k } }
  return { points: pts, labelAt: { x: (pts[li].x + pts[li + 1].x) / 2, y: (pts[li].y + pts[li + 1].y) / 2 } }
}

/** True if the polyline passes through any box (shrunk by 3px so touching doesn't count). */
export function crossesAny(pts: Pt[], boxes: Box[]): boolean {
  return boxes.some((b) => {
    const x0 = b.x + 3, x1 = b.x + b.w - 3, y0 = b.y + 3, y1 = b.y + b.h - 3
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i], q = pts[i + 1]
      if (Math.max(p.x, q.x) > x0 && Math.min(p.x, q.x) < x1 && Math.max(p.y, q.y) > y0 && Math.min(p.y, q.y) < y1) return true
    }
    return false
  })
}
