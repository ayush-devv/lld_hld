// Print referenceable titles from kb/index/<id>.json (for authoring course/syllabus.json).
// Usage: node kb/tools/list-index.mjs <id> [maxDepth]
import fs from 'node:fs'
import path from 'node:path'
const [id, depth = '6'] = process.argv.slice(2)
const file = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'index', `${id}.json`)
const { entries } = JSON.parse(fs.readFileSync(file, 'utf8'))
const rows = entries
  .filter((e) => e.depth === undefined || e.depth <= Number(depth))
  .map((e) => e.ch !== undefined ? `${e.ch}. ${e.title}` : `${e.unique === false ? '(dup) ' : ''}${e.section ? `[${e.section}] ` : ''}${e.title}`)
console.log(rows.join(' ; '))
