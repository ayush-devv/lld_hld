// Builds kb/index/*.json: heading/item → URL indexes for each GitHub source. Metadata only — no source text is stored.
// Re-runnable: fetches the live READMEs/trees, so the index stays current as the repos change.
// Usage: node kb/tools/build-index.mjs
// Self-check: computed GitHub anchors are validated against each README's own table-of-contents links.
import fs from 'node:fs'
import path from 'node:path'

const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'index')
const UA = { 'User-Agent': 'interview-studio-index-builder' }
const get = async (url) => {
  const r = await fetch(url, { headers: UA })
  if (!r.ok) throw new Error(`${r.status} ${url}`)
  return r.text()
}

// GitHub heading slug: strip markdown links/code/emoji/punctuation, lowercase, spaces → '-', repeats get -1, -2...
function slugger() {
  const seen = new Map()
  return (heading) => {
    const text = heading.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').replace(/`/g, '')
    let s = text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
    const n = seen.get(s)
    seen.set(s, (n ?? -1) + 1)
    return n === undefined ? s : `${s}-${n + 1}`
  }
}

// Every heading → anchor URL. `unique` marks headings whose text appears once (only those may be referenced by title).
function headingIndex(md, base) {
  const slug = slugger()
  const entries = []
  let inFence = false
  for (const line of md.split('\n')) {
    if (/^\s*```/.test(line)) inFence = !inFence
    if (inFence) continue
    const m = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/)
    if (!m) continue
    const title = m[2].replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/`/g, '').trim()
    entries.push({ title, depth: m[1].length, url: `${base}#${slug(m[2])}` })
  }
  const counts = new Map()
  for (const e of entries) counts.set(e.title, (counts.get(e.title) ?? 0) + 1)
  for (const e of entries) e.unique = counts.get(e.title) === 1
  // Self-check against the README's own in-page links (its TOC).
  const anchors = new Set(entries.map((e) => e.url.split('#')[1]))
  const tocLinks = [...md.matchAll(/\]\(#([^)\s]+)\)/g)].map((m) => decodeURIComponent(m[1]))
  const missing = [...new Set(tocLinks.filter((a) => !anchors.has(a)))]
  return { entries, toc: { links: tocLinks.length, unmatched: missing } }
}

// Links in list items and table rows (link text → url), grouped by the heading they sit under.
// Repo-relative links (e.g. problems/parking-lot.md) are resolved against the repo.
function itemIndex(md, skip, blobBase) {
  const items = []
  let heading = ''
  for (const line of md.split('\n')) {
    const h = line.match(/^#{1,6}\s+(.*)/)
    if (h) { heading = h[1].replace(/[^\p{L}\p{N}\s&/+-]/gu, '').trim(); continue }
    if (skip.test(heading)) continue
    const row = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)/)?.[1] ?? (/^\s*\|/.test(line) ? line : null)
    if (!row) continue
    for (const m of row.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
      const href = m[2]
      if (href.startsWith('#') || /^(mailto:|\.\.\/)/.test(href)) continue
      items.push({ title: m[1].trim(), section: heading, url: /^https?:/.test(href) ? href : `${blobBase}/${href.replace(/^\.\//, '')}` })
    }
  }
  return items
}

const sources = {
  primer: { repo: 'donnemartin/system-design-primer', branch: 'master', file: 'README.md', kind: 'headings' },
  karan: { repo: 'karanpratapsingh/system-design', branch: 'main', file: 'README.md', kind: 'headings' },
  'algomaster-hld': { repo: 'ashishps1/awesome-system-design-resources', branch: 'main', file: 'README.md', kind: 'items' },
  'algomaster-lld': { repo: 'ashishps1/awesome-low-level-design', branch: 'main', file: 'README.md', kind: 'items' },
  xu: { repo: 'liquidslr/system-design-notes', branch: 'main', kind: 'chapters' },
}
const SKIP_RESOURCES = /Courses|Newsletter|Books|YouTube|Contributing|Additional|Must-Read|Start Here/i

fs.mkdirSync(OUT, { recursive: true })
const fetchedAt = new Date().toISOString().slice(0, 10)
let failed = false
for (const [id, s] of Object.entries(sources)) {
  const repoUrl = `https://github.com/${s.repo}`
  let doc
  if (s.kind === 'chapters') {
    const tree = JSON.parse(await get(`https://api.github.com/repos/${s.repo}/git/trees/${s.branch}?recursive=1`))
    const dirs = tree.tree.filter((n) => n.type === 'tree' && /^\d+\.\s/.test(n.path) && !n.path.includes('/'))
    const entries = dirs.map((d) => {
      const m = d.path.match(/^(\d+)\.\s+(.*)$/)
      // Folder names used verbatim (some contain double spaces); URL-encoded per path segment.
      return { ch: Number(m[1]), title: m[2].trim(), folder: d.path, url: `${repoUrl}/tree/${s.branch}/${encodeURIComponent(d.path)}` }
    }).sort((a, b) => a.ch - b.ch)
    doc = { entries }
  } else {
    const md = await get(`https://raw.githubusercontent.com/${s.repo}/${s.branch}/${s.file}`)
    const base = `${repoUrl}/blob/${s.branch}/${s.file}`
    if (s.kind === 'headings') {
      doc = headingIndex(md, base)
      if (doc.toc.unmatched.length) { failed = true; console.error(`${id}: ${doc.toc.unmatched.length} TOC anchors not produced by our slugger:`, doc.toc.unmatched.slice(0, 10)) }
    } else doc = { entries: itemIndex(md, SKIP_RESOURCES, `${repoUrl}/blob/${s.branch}`) }
  }
  fs.writeFileSync(path.join(OUT, `${id}.json`), JSON.stringify({ id, repo: s.repo, fetchedAt, ...doc }, null, 1) + '\n')
  const extra = doc.toc ? ` · TOC links ${doc.toc.links}, unmatched ${doc.toc.unmatched.length}` : ''
  console.log(`${id.padEnd(15)} ${String(doc.entries.length).padStart(4)} entries${extra}`)
}
process.exit(failed ? 1 : 0)
