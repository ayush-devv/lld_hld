// Course engine: problems (statement + hidden answer key + lesson), the current mode/problem/stage, and a per-session event log.
//   course/problems/<id>/{problem,key,lesson}.json + diagrams/*.json   (read-only content, validated at load)
//   course/progress/state.json                                         (current session)
//   course/progress/sessions/<start>-<mode>-<problem>.jsonl            (hint rungs, stage gates, mistakes, leaks, recall)
// Rules that must always hold are enforced HERE, in code, not in prompts: the hint floor per mode, and "Mock: Claude never draws".
import fs from 'node:fs'
import path from 'node:path'
import { keySchema, lessonSchema, problemSchema, STAGES, type AnswerKey, type Lesson, type Problem, type Stage } from '../shared/problem'
import type { DiagramSpec } from '../shared/types'
import { validateSpec } from '../shared/validate'
import type { Store } from './store'

export const MODES = ['free', 'learn', 'design', 'mock'] as const
export type Mode = (typeof MODES)[number]
/** Hint ladder (research 04: design-room + OATutor + Khanmigo). Lower rungs reveal less. */
export const RUNGS = ['reask', 'narrow', 'tension', 'binary', 'partial', 'worked'] as const
export type Rung = (typeof RUNGS)[number]
const FLOOR: Record<Mode, Rung> = { free: 'worked', learn: 'worked', design: 'partial', mock: 'binary' }

export type Loaded = { problem: Problem; key: AnswerKey; lesson: Lesson; dir: string }
export type SessionState = {
  mode: Mode; problem?: string; stage?: Stage; scenario?: string; diagram?: string
  startedAt?: string; sessionFile?: string; hints: number
}

export class Course {
  private problems = new Map<string, Loaded>()
  readonly errors: string[] = []
  private state: SessionState = { mode: 'free', hints: 0 }

  constructor(private problemsDir: string, private progressDir: string, private store: Store) {
    this.load()
    try { this.state = { ...this.state, ...JSON.parse(fs.readFileSync(path.join(progressDir, 'state.json'), 'utf8')) } } catch { /* first run */ }
  }

  private load() {
    if (!fs.existsSync(this.problemsDir)) return
    for (const d of fs.readdirSync(this.problemsDir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue
      const dir = path.join(this.problemsDir, d.name)
      try {
        const read = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
        const problem = problemSchema.parse(read('problem.json'))
        if (problem.id !== d.name) throw new Error(`id "${problem.id}" must match the folder name`)
        const loaded: Loaded = { problem, key: keySchema.parse(read('key.json')), lesson: lessonSchema.parse(read('lesson.json')), dir }
        for (const f of [loaded.lesson.diagram, loaded.key.references.studyMap, loaded.key.references.inTheRoom]) this.diagramFile(loaded, f)
        const maxStep = Math.max(...this.diagramFile(loaded, loaded.lesson.diagram).steps.map((s) => s.n))
        const bad = loaded.lesson.beats.filter((b) => b.step > maxStep)
        if (bad.length) throw new Error(`lesson beats point at steps beyond ${maxStep}`)
        this.problems.set(problem.id, loaded)
      } catch (e) {
        const msg = `problem "${d.name}" skipped: ${(e as Error).message.slice(0, 400)}`
        this.errors.push(msg); console.log(`[course] ${msg}`)
      }
    }
  }
  private diagramFile(p: Loaded, rel: string): DiagramSpec {
    const file = path.resolve(p.dir, rel)
    if (!file.startsWith(p.dir + path.sep)) throw new Error(`diagram path escapes the problem folder: ${rel}`)
    const spec = JSON.parse(fs.readFileSync(file, 'utf8')) as DiagramSpec
    const errs = validateSpec(spec)
    if (errs.length) throw new Error(`${rel}: ${errs.map((e) => `${e.path} ${e.message}`).join('; ')}`)
    return spec
  }

  list() { return [...this.problems.values()].map(({ problem: p }) => ({ id: p.id, title: p.title, level: p.level, unit: p.unit, minutes: p.minutes })) }
  get(id: string) { return this.problems.get(id) }
  session(): SessionState { return { ...this.state } }
  floor(mode: Mode = this.state.mode) { return FLOOR[mode] }

  /** Start a session: picks the scenario (fresh numbers each Design/Mock round), puts the mode's diagram in the store, returns its id. */
  start(mode: Mode, problemId?: string): { state: SessionState; diagram?: string } {
    if (mode === 'free') { this.state = { mode: 'free', hints: 0 }; this.saveState(); return { state: this.session() } }
    const p = problemId ? this.problems.get(problemId) : undefined
    if (!p) throw new Error(`no problem "${problemId}" (see list_problems)`)
    let diagram: string
    if (mode === 'learn') {
      const spec = { ...this.diagramFile(p, p.lesson.diagram), id: `${p.problem.id}-lesson` }
      this.store.putSpec(spec) // always refresh: an existing canvas reconciles in place (nothing the user moved jumps)
      diagram = spec.id
    } else {
      diagram = `${p.problem.id}-${mode}` // the learner's own canvas; Claude scribes in Design and only observes in Mock
      if (!this.store.get(diagram)) this.store.putSpec({ id: diagram, title: `${p.problem.title}: your ${mode === 'mock' ? 'mock interview' : 'design'}`, steps: [{ n: 1, title: 'Your design' }], groups: [], nodes: [], edges: [] })
    }
    const startedAt = new Date().toISOString()
    const scenarios = p.key.scenarios
    const scenario = mode === 'learn' ? scenarios[0].id : scenarios[Math.floor(Math.random() * scenarios.length)].id
    this.state = {
      mode, problem: p.problem.id, diagram, scenario, startedAt, hints: 0,
      stage: mode === 'learn' ? undefined : STAGES[0],
      sessionFile: `${startedAt.replace(/[:.]/g, '-')}-${mode}-${p.problem.id}.jsonl`,
    }
    this.saveState()
    this.log({ type: 'start', mode, problem: p.problem.id, scenario })
    return { state: this.session(), diagram }
  }

  setStage(stage: Stage, summary: string) {
    if (this.state.mode !== 'design' && this.state.mode !== 'mock') throw new Error('stages exist only in Design and Mock mode')
    const from = this.state.stage
    this.state.stage = stage; this.saveState()
    this.log({ type: 'stage', from, to: stage, summary })
  }

  /** A hint was given. Below the mode's floor is refused: the hint ladder is enforced in code. */
  hint(rung: Rung, topic: string): { ok: true; used: number; floor: Rung } | { ok: false; error: string } {
    const floor = this.floor()
    if (RUNGS.indexOf(rung) > RUNGS.indexOf(floor))
      return { ok: false, error: `"${rung}" is below the hint floor for ${this.state.mode} mode (lowest allowed: "${floor}"). Give a "${floor}" hint at most; do not reveal more.` }
    this.state.hints++; this.saveState()
    this.log({ type: 'hint', rung, topic })
    return { ok: true, used: this.state.hints, floor }
  }

  log(ev: Record<string, unknown>) {
    if (!this.state.sessionFile) return
    const file = path.join(this.progressDir, 'sessions', this.state.sessionFile)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.appendFileSync(file, JSON.stringify({ t: new Date().toISOString(), ...ev }) + '\n')
  }

  /** Summary over all session logs: what was done per problem, recent mistakes, hint use. */
  progress() {
    const dir = path.join(this.progressDir, 'sessions')
    const out: Record<string, { sessions: number; modes: string[]; mistakes: string[]; hints: number; leaks: number; recall: { ok: number; total: number } }> = {}
    if (!fs.existsSync(dir)) return { problems: out }
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl')).sort()) {
      let pid = ''
      for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean)) {
        let ev: Record<string, unknown>; try { ev = JSON.parse(line) } catch { continue }
        if (ev.type === 'start') pid = String(ev.problem)
        if (!pid) continue
        const p = (out[pid] ??= { sessions: 0, modes: [], mistakes: [], hints: 0, leaks: 0, recall: { ok: 0, total: 0 } })
        if (ev.type === 'start') { p.sessions++; if (!p.modes.includes(String(ev.mode))) p.modes.push(String(ev.mode)) }
        if (ev.type === 'mistake') p.mistakes.push(String(ev.detail))
        if (ev.type === 'hint') p.hints++
        if (ev.type === 'leak') p.leaks++
        if (ev.type === 'recall') { p.recall.total++; if (ev.correct) p.recall.ok++ }
      }
    }
    for (const p of Object.values(out)) p.mistakes = p.mistakes.slice(-10)
    return { problems: out }
  }

  private saveState() {
    fs.mkdirSync(this.progressDir, { recursive: true })
    const file = path.join(this.progressDir, 'state.json'), tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 1) + '\n'); fs.renameSync(tmp, file)
  }
}
