// Disk store: the studio server is the single owner of state. One folder per diagram under course/diagrams/<id>/:
//   spec.json    the semantic spec (what Claude writes; git-friendly)
//   canvas.json  { step, document } — the tldraw document (tutor shapes + the user's own drawing) and the current step
// plus course/diagrams/studio.json { current } — the diagram the canvas opens.
import fs from 'node:fs'
import path from 'node:path'
import type { DiagramSpec } from '../shared/types'

export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/ // also the folder name, so no path tricks

export interface CanvasState { step: number; document: { store: Record<string, unknown>; schema: unknown } }
export interface Diagram { id: string; spec: DiagramSpec; canvas: CanvasState | null }

export class Store {
  constructor(readonly root: string) { fs.mkdirSync(root, { recursive: true }) }

  private dir(id: string) {
    if (!ID_RE.test(id)) throw new Error(`bad diagram id "${id}"`)
    return path.join(this.root, id)
  }
  // Write to a temp file, then rename: a crash mid-write never leaves a half-written JSON file behind.
  private writeJson(file: string, value: unknown) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(value, null, 1) + '\n')
    fs.renameSync(tmp, file)
  }
  private readJson<T>(file: string): T | null {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw new Error(`cannot read ${file}: ${(e as Error).message}`)
    }
  }

  list(): { id: string; title: string; updatedAt: string }[] {
    return fs.readdirSync(this.root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && ID_RE.test(d.name))
      .flatMap((d) => {
        const spec = this.readJson<DiagramSpec>(path.join(this.root, d.name, 'spec.json'))
        if (!spec) return []
        const files = ['spec.json', 'canvas.json'].map((f) => path.join(this.root, d.name, f)).filter((f) => fs.existsSync(f))
        const mtime = Math.max(...files.map((f) => fs.statSync(f).mtimeMs))
        return [{ id: d.name, title: spec.title, updatedAt: new Date(mtime).toISOString() }]
      })
      .sort((a, b) => a.id.localeCompare(b.id))
  }
  get(id: string): Diagram | null {
    const spec = this.readJson<DiagramSpec>(path.join(this.dir(id), 'spec.json'))
    return spec ? { id, spec, canvas: this.readJson<CanvasState>(path.join(this.dir(id), 'canvas.json')) } : null
  }
  putSpec(spec: DiagramSpec) { this.writeJson(path.join(this.dir(spec.id), 'spec.json'), spec) }
  putCanvas(id: string, state: CanvasState) {
    if (!fs.existsSync(path.join(this.dir(id), 'spec.json'))) throw new Error(`no diagram "${id}"`)
    this.writeJson(path.join(this.dir(id), 'canvas.json'), state)
  }
  get current(): string | null {
    const c = this.readJson<{ current: string }>(path.join(this.root, 'studio.json'))?.current
    return c && ID_RE.test(c) && this.get(c) ? c : this.list()[0]?.id ?? null
  }
  set current(id: string | null) {
    if (!id) return
    this.dir(id) // validates the id
    this.writeJson(path.join(this.root, 'studio.json'), { current: id })
  }
}
