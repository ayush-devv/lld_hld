// Builds course/TRACKER.md from course/syllabus.json + kb/index/*.json + the interview-mentor roadmap/progress.
// Fails closed (exit 1) on: a ref that doesn't resolve, an ambiguous heading without #n, a unit title that no longer
// matches roadmap.md, or a unit missing from / duplicated across levels.
// Usage: node course/tools/build-tracker.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..')
const home = (p) => p.replace(/^~/, os.homedir())
const syllabus = JSON.parse(fs.readFileSync(process.env.SYLLABUS || path.join(ROOT, 'course/syllabus.json'), 'utf8')) // SYLLABUS= for tests
const index = Object.fromEntries(
  fs.readdirSync(path.join(ROOT, 'kb/index')).filter((f) => f.endsWith('.json'))
    .map((f) => { const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'kb/index', f), 'utf8')); return [j.id, j] }))

// DDIA is a book (no URLs); only these chapter titles are accepted (2nd edition, Kleppmann & Riccomini 2026).
const DDIA = ['Trade-Offs in Data Systems Architecture', 'Defining Nonfunctional Requirements', 'Data Models and Query Languages',
  'Storage and Retrieval', 'Encoding and Evolution', 'Replication', 'Sharding', 'Transactions', 'The Trouble with Distributed Systems',
  'Consistency and Consensus', 'Batch Processing', 'Stream Processing', 'A Philosophy of Streaming Systems', 'Doing the Right Thing']
const LABEL = { primer: 'Primer', karan: 'Karan', xu: 'Xu', 'algomaster-hld': 'AlgoMaster', 'algomaster-lld': 'AlgoMaster', ddia: 'DDIA' }

const errors = []
const used = new Map(Object.keys(index).map((k) => [k, new Set()]))

function resolve(ref, where) {
  const m = ref.match(/^([\w-]+):\s*(.+?)(?:\s+#(\d+))?$/)
  if (!m) { errors.push(`${where}: bad ref syntax "${ref}"`); return null }
  const [, src, title, nth] = m
  if (src === 'ddia') {
    const ch = DDIA.indexOf(title)
    if (ch < 0) { errors.push(`${where}: unknown DDIA chapter "${title}"`); return null }
    return { src, label: `DDIA ch ${ch + 1} · ${title}`, url: null }
  }
  const idx = index[src]
  if (!idx) { errors.push(`${where}: unknown source "${src}"`); return null }
  if (src === 'xu') {
    const e = idx.entries.find((x) => x.ch === Number(title))
    if (!e) { errors.push(`${where}: no Xu chapter ${title}`); return null }
    used.get(src).add(e.url)
    return { src, label: `Xu ch ${e.ch} · ${e.title}`, url: e.url }
  }
  const hits = idx.entries.filter((x) => x.title === title)
  if (!hits.length) { errors.push(`${where}: "${title}" not found in ${src}`); return null }
  if (hits.length > 1 && !nth) { errors.push(`${where}: "${title}" appears ${hits.length}× in ${src}; add #n`); return null }
  const e = hits[(Number(nth) || 1) - 1]
  if (!e) { errors.push(`${where}: "${title}" has no occurrence #${nth} in ${src}`); return null }
  used.get(src).add(e.url)
  return { src, label: title, url: e.url }
}

// --- roadmap title check (verbatim) ---
const roadmapPath = home(syllabus.roadmap)
const roadmapTitles = new Map()
if (fs.existsSync(roadmapPath)) {
  for (const m of fs.readFileSync(roadmapPath, 'utf8').matchAll(/^\*\*([HLA]\d+) · (.+?)\*\*\s*$/gm)) roadmapTitles.set(m[1], m[2])
} else errors.push(`roadmap not found at ${roadmapPath}`)
for (const [id, u] of Object.entries(syllabus.units)) {
  const t = roadmapTitles.get(id)
  if (roadmapTitles.size && t !== u.title) errors.push(`${id}: title "${u.title}" ≠ roadmap "${t ?? '(missing)'}"`)
}
const inLevels = syllabus.levels.flatMap((l) => l.units)
for (const id of Object.keys(syllabus.units)) {
  const n = inLevels.filter((x) => x === id).length
  if (n !== 1) errors.push(`${id}: appears in ${n} levels (must be exactly 1)`)
}
for (const id of inLevels) if (!syllabus.units[id]) errors.push(`level lists unknown unit ${id}`)

// --- progress (read-only): current units + done table ---
const progressPath = home(syllabus.progress)
const progress = fs.existsSync(progressPath) ? fs.readFileSync(progressPath, 'utf8') : ''
const current = new Set([...(progress.match(/current units:\s*([^\n·]+)/)?.[1] ?? '').matchAll(/\b([HL]\d+)\b/g)].map((m) => m[1]))
const done = new Set([...progress.matchAll(/^\|\s*([HL]\d+)\s*\|/gm)].map((m) => m[1]))

// --- resolve everything ---
const ROLES = [['checklist', 'Concepts'], ['read', 'Read'], ['practice', 'Practice']]
const resolved = {}
let refCount = 0
for (const [id, u] of Object.entries(syllabus.units)) {
  resolved[id] = {}
  for (const [role] of ROLES) {
    resolved[id][role] = (u[role] ?? []).map((r) => { refCount++; return resolve(r, `${id}.${role}`) }).filter(Boolean)
  }
}

if (errors.length) {
  console.error(`FAIL: ${errors.length} problem(s)\n  ` + errors.join('\n  '))
  process.exit(1)
}

// --- render ---
const link = (r) => (r.url ? `[${r.label}](${r.url})` : r.label) + (r.src === 'algomaster-hld' || r.src === 'algomaster-lld' || r.src === 'ddia' ? '' : ` · ${LABEL[r.src]}`)
const status = (id) => (done.has(id) ? '✅' : current.has(id) ? '▶️' : '⬜')
const lines = []
lines.push('# Study tracker', '',
  `_Generated by \`node course/tools/build-tracker.mjs\` from \`course/syllabus.json\` — don't edit by hand._  `,
  `_Topics per unit live in the interview-mentor roadmap; this file adds the sources. Status comes from \`${syllabus.progress}\` (✅ done · ▶️ current · ⬜ not started)._`, '',
  `**You are here:** ${[...current].join(', ') || '(no current unit in progress.md)'} · done ${done.size}/${Object.keys(syllabus.units).length} units`, '')

for (const lvl of syllabus.levels) {
  lines.push(`## ${lvl.title}`, '', '| | Unit | Concepts | Read | Practice |', '|---|---|---|---|---|')
  for (const id of lvl.units) {
    const r = resolved[id]
    lines.push(`| ${status(id)} | [${id} · ${syllabus.units[id].title}](#${id.toLowerCase()}) | ${r.checklist.length || ''} | ${r.read.length || ''} | ${r.practice.length || ''} |`)
  }
  lines.push('')
  for (const id of lvl.units) {
    const r = resolved[id]
    lines.push(`<a id="${id.toLowerCase()}"></a>`, `### ${status(id)} ${id} · ${syllabus.units[id].title}`, '')
    for (const [role, label] of ROLES) {
      if (!r[role].length) continue
      lines.push(`**${label}**`, ...r[role].map((x) => `- [ ] ${link(x)}`), '')
    }
    if (!ROLES.some(([role]) => r[role].length)) lines.push('_No external sources mapped: taught from the roadmap and the tutor._', '')
  }
}

// Candidates: items in the source lists that no unit references. Suggestions only — the roadmap stays selective.
lines.push('## Candidates not in the roadmap', '',
  '_Concepts and problems from the source lists that no unit uses yet. These are **suggestions**, not to-dos: add one to a unit in `syllabus.json` only if you decide to study it._', '')
for (const src of ['algomaster-hld', 'algomaster-lld', 'xu']) {
  const left = index[src].entries.filter((e) => !used.get(src).has(e.url))
  if (!left.length) continue
  lines.push(`**${src}** (${left.length})`, ...left.map((e) => `- [${e.ch ? `Xu ch ${e.ch} · ` : ''}${e.title}](${e.url})${e.section ? ` _(${e.section})_` : ''}`), '')
}
lines.push('---', `Index fetched: ${Object.values(index).map((i) => `${i.id} ${i.fetchedAt}`).join(' · ')}. Refresh with \`node kb/tools/build-index.mjs\`.`)

fs.writeFileSync(path.join(ROOT, 'course/TRACKER.md'), lines.join('\n') + '\n')
const cand = ['algomaster-hld', 'algomaster-lld', 'xu'].map((s) => `${s} ${index[s].entries.filter((e) => !used.get(s).has(e.url)).length}`).join(', ')
console.log(`OK: ${refCount} refs resolved, 0 unresolved · ${Object.keys(syllabus.units).length} units · current: ${[...current].join(', ')} · candidates: ${cand}`)
