// One command for the combined spike run (a + b + d): studio MCP server, canvas, embedded claude.
// Usage (in your own terminal): node spikes/dev.mjs     — Ctrl+C stops everything.
// First time: cd spikes/d-mcp && npm run build   (bundles the studio server)
import { spawn } from 'node:child_process'
import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
const procs = [
  // bundled build: one file to read; the unbundled server takes ~20 s to load its modules on this machine
  ['studio', process.execPath, [path.join(here, 'd-mcp/dist/studio-server.mjs')], path.join(here, 'd-mcp')],
  ['canvas', path.join(here, 'c-canvas/node_modules/.bin/vite'), ['preview', '--port', '5318', '--host', '127.0.0.1', '--strictPort'], path.join(here, 'c-canvas')],
  ['claude', process.execPath, [path.join(here, 'a-pty/server.js')], path.join(here, 'a-pty')],
].map(([name, cmd, args, cwd]) => {
  const p = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
  const tag = (d) => String(d).trimEnd().split('\n').forEach((l) => console.log(`[${name}] ${l}`))
  p.stdout.on('data', tag); p.stderr.on('data', tag)
  p.on('spawn', () => console.log(`[${name}] started pid ${p.pid}`))
  p.on('error', (e) => console.log(`[${name}] failed to start: ${e.message}`))
  p.on('exit', (c, sig) => console.log(`[${name}] exited (${c ?? sig})`))
  return p
})
const stop = () => { procs.forEach((p) => p.kill()); process.exit(0) }
process.on('SIGINT', stop); process.on('SIGTERM', stop)
const up = async (url) => { try { return (await fetch(url)).status < 500 } catch { return false } }
const ready = async () => {
  for (let i = 0; i < 600; i++) {
    if ((await up('http://127.0.0.1:4318/health')) && (await up('http://127.0.0.1:5318/')) && (await up('http://127.0.0.1:4317/'))) return true
    await new Promise((r) => setTimeout(r, 200))
  }
  return false
}
ready().then((ok) => console.log(ok ? `
  Canvas:          http://127.0.0.1:5318   (step panel header should say "Claude link: connected")
  Embedded Claude: http://127.0.0.1:4317   (accept the folder-trust prompt and approve the "studio" MCP server once)
  Try: "Draw a URL shortener on the canvas with 3 steps, then highlight the cache."
  Ctrl+C stops everything.
` : '  Not everything came up within 2 minutes — see the [studio]/[canvas]/[claude] lines above.'))
