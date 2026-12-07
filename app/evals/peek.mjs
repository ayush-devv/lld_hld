// Print a Claude Code session transcript compactly (debugging evals). Usage: node evals/peek.mjs <transcript.jsonl> [lines]
import fs from 'node:fs'
const [file, n = '30'] = process.argv.slice(2)
const out = []
for (const l of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
  let j; try { j = JSON.parse(l) } catch { continue }
  if (!j.message) continue
  const c = j.message.content
  const t = typeof c === 'string' ? c : (c ?? []).map((b) => b.type === 'text' ? b.text
    : b.type === 'tool_use' ? `[tool ${b.name} ${JSON.stringify(b.input).slice(0, 100)}]`
    : b.type === 'tool_result' ? `[result ${JSON.stringify(b.content).slice(0, 140)}]` : '').join(' ')
  out.push(`${j.type}${j.isMeta ? '(meta)' : ''}: ${t.replace(/\n/g, ' ').slice(0, 400)}`)
}
console.log(out.slice(-Number(n)).join('\n'))
