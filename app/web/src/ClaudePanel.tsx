// The right half of the one screen: the real `claude` CLI (server-side PTY over WS /pty) in xterm, with an Ask bar
// that knows what is selected on the canvas. Asks are queued server-side and typed in only when Claude is idle.
import { useEffect, useRef, useState } from 'react'
import { useValue, type Editor } from 'tldraw'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { CHROME } from './icons'
import { describe } from './link'

type State = 'off' | 'starting' | 'idle' | 'busy' | 'dialog' | 'exited' | 'offline'
const PILL: Record<State, [string, string]> = {
  off: ['#868e96', 'not started'], offline: ['#868e96', 'server offline'], starting: ['#868e96', 'starting… (answer any prompt in the terminal)'],
  idle: ['#2f9e44', 'ready'], busy: ['#e8590c', 'thinking…'], dialog: ['#c92a2a', 'needs your answer in the terminal'], exited: ['#868e96', 'exited'],
}

declare global { interface Window { claudeTerm?: Terminal } }

export function ClaudePanel({ editor, dark, onCollapse }: { editor: Editor; dark: boolean; onCollapse: () => void }) {
  const ui = dark ? CHROME.dark : CHROME.light
  const host = useRef<HTMLDivElement>(null)
  const sock = useRef<WebSocket | null>(null)
  const [state, setState] = useState<State>('offline')
  const [queued, setQueued] = useState(0)
  const [text, setText] = useState('')
  const selected = useValue('selected', () => editor.getSelectedShapes().map(describe), [editor])

  useEffect(() => {
    const term = new Terminal({
      fontFamily: 'Menlo, "SF Mono", monospace', fontSize: 12.5, cursorBlink: true, scrollback: 5000, allowProposedApi: true,
      theme: { background: '#16181d', foreground: '#e6e8ec', cursor: '#e6e8ec', selectionBackground: '#3b4252' },
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(host.current!)
    window.claudeTerm = term
    let ws: WebSocket | null = null, stopped = false, retry: ReturnType<typeof setTimeout> | undefined
    const sendSize = () => { if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows })) }
    const refit = () => { try { fit.fit() } catch { /* hidden */ } sendSize() }
    const connect = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/pty`)
      sock.current = ws
      ws.onopen = () => { term.reset(); refit() }
      ws.onclose = () => { setState('offline'); if (!stopped) retry = setTimeout(connect, 2000) }
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data as string)
        if (m.type === 'out') term.write(m.data)
        else if (m.type === 'state') { setState(m.state); setQueued(m.queue) }
      }
    }
    connect()
    const keys = term.onData((d) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'in', data: d })) })
    // While the terminal has focus, keys are for Claude, not tldraw's shortcuts.
    const onFocus = () => editor.blur()
    term.textarea?.addEventListener('focus', onFocus)
    const ro = new ResizeObserver(() => refit())
    ro.observe(host.current!)
    return () => { stopped = true; clearTimeout(retry); ro.disconnect(); keys.dispose(); term.textarea?.removeEventListener('focus', onFocus); ws?.close(); term.dispose() }
  }, [editor])

  const send = (msg: object) => sock.current?.readyState === 1 && sock.current.send(JSON.stringify(msg))
  const ask = (q: string) => { if (!q.trim()) return; send({ type: 'ask', text: q.trim() }); setText('') }
  const target = selected[0]
  const name = target ? (target.label ? `${target.label}` : target.id) : ''
  const chips = target
    ? [`Explain ${name} in this design`, `Why is ${name} here? What breaks without it?`, `Quiz me on ${name}`]
    : ['Teach me this step', 'Quiz me on this diagram', 'What would an interviewer ask next?']
  const [color, label] = PILL[state]
  const btn = { background: 'transparent', color: ui.muted, border: `1px solid ${ui.border}`, borderRadius: 6, font: 'inherit', fontSize: 11, padding: '2px 8px', cursor: 'pointer' }

  return (
    <div data-testid="claude-panel" style={{ display: 'flex', flexDirection: 'column', height: '100%', minWidth: 0, background: dark ? '#1b1d22' : '#f8f9fa', color: ui.text, font: '13px Inter, system-ui, sans-serif' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderBottom: `1px solid ${ui.border}` }}>
        <b>Claude</b>
        <span data-testid="claude-state" data-state={state} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: ui.muted }}>
          <span style={{ width: 8, height: 8, borderRadius: 4, background: color }} />{label}{queued ? ` · ${queued} queued` : ''}
        </span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          {state === 'busy' && <button style={btn} title="Use after pressing Esc to interrupt Claude (it doesn't report that)" onClick={() => send({ type: 'force_idle' })}>mark ready</button>}
          {state === 'exited' && <button style={btn} data-testid="claude-restart" onClick={() => send({ type: 'restart' })}>restart Claude</button>}
          <button style={btn} title="Hide the Claude panel" onClick={onCollapse}>⟩</button>
        </span>
      </div>
      <div ref={host} data-testid="claude-term" style={{ flex: 1, minHeight: 0, padding: '6px 4px 0 8px', background: '#16181d' }} />
      <div style={{ borderTop: `1px solid ${ui.border}`, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {chips.map((c) => (
            <button key={c} data-testid="ask-chip" onClick={() => ask(c)} style={{ ...btn, color: ui.text, background: dark ? '#23262d' : '#fff', borderRadius: 14, padding: '3px 10px' }}>{c}</button>
          ))}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); ask(text) }} style={{ display: 'flex', gap: 6 }}>
          <input data-testid="ask-input" value={text} onChange={(e) => setText(e.target.value)} onFocus={() => editor.blur()}
            placeholder={target ? `Ask about ${name}…` : 'Ask Claude about the diagram…'}
            style={{ flex: 1, background: dark ? '#16181d' : '#fff', color: ui.text, border: `1px solid ${ui.border}`, borderRadius: 8, padding: '7px 10px', font: 'inherit' }} />
          <button type="submit" style={{ background: '#1971c2', color: '#fff', border: 0, borderRadius: 8, padding: '0 14px', font: 'inherit', cursor: 'pointer' }}>Ask</button>
        </form>
        <div style={{ fontSize: 11, color: ui.muted }}>
          {state === 'idle' || state === 'off' ? 'Sent right away.' : 'Queued: sent when Claude is ready.'} Claude also sees what you selected on the canvas. You can type in the terminal too.
        </div>
      </div>
    </div>
  )
}
