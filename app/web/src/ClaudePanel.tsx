// The right half of the one screen: the real `claude` CLI (server-side PTY over WS /pty) in xterm, with an Ask bar
// that knows what is selected on the canvas. Asks are queued server-side and typed in only when Claude is idle.
import { useEffect, useRef, useState } from 'react'
import { useValue, type Editor } from 'tldraw'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { CHROME } from './icons'
import { describe, session$, type Mode } from './link'

type State = 'off' | 'starting' | 'idle' | 'busy' | 'dialog' | 'exited' | 'offline'
const PILL: Record<State, [string, string]> = {
  off: ['#868e96', 'not started'], offline: ['#868e96', 'server offline'], starting: ['#868e96', 'starting… (answer any prompt in the terminal)'],
  idle: ['#2f9e44', 'ready'], busy: ['#e8590c', 'thinking…'], dialog: ['#c92a2a', 'needs your answer in the terminal'], exited: ['#868e96', 'exited'],
}

declare global { interface Window { claudeTerm?: Terminal } }

export function ClaudePanel({ editor, dark, onCollapse, onMode }: { editor: Editor; dark: boolean; onCollapse: () => void; onMode: (mode: Mode, problem?: string) => void }) {
  const ui = dark ? CHROME.dark : CHROME.light
  const host = useRef<HTMLDivElement>(null)
  const sock = useRef<WebSocket | null>(null)
  const [state, setState] = useState<State>('offline')
  const [queued, setQueued] = useState(0)
  const [text, setText] = useState('')
  const [needsLogin, setNeedsLogin] = useState(false)
  const selected = useValue('selected', () => editor.getSelectedShapes().map(describe), [editor])
  const sess = useValue('session', () => session$.get(), [])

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
        if (m.type === 'out') { term.write(m.data); if (/Please run \/login|Login expired|Not logged in/.test(m.data)) setNeedsLogin(true) }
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
  const mode = sess.session.mode
  // Quick asks per mode. In Mock there is deliberately no "explain" help: the candidate drives (PRODUCT #2, #9).
  const chips = mode === 'mock' ? ['Can I get a hint?', 'Can you repeat the requirements?', "I'm done: end the interview"]
    : mode === 'design' ? ["I'm done with this stage", 'Give me a hint', 'What numbers can you give me?', ...(target ? [`Is ${name} justified here?`] : [])]
    : mode === 'learn' ? ['Next step', ...(target ? [`Explain ${name} in this design`, `Why is ${name} here?`] : ['Explain this step again']), 'Quiz me (recall check)']
    : target ? [`Explain ${name} in this design`, `Why is ${name} here? What breaks without it?`, `Quiz me on ${name}`]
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
      <SessionBar dark={dark} onStart={(m, pid, title) => {
        onMode(m, pid)
        if (m !== 'free') ask(m === 'learn' ? `Start the lesson: ${title}.` : m === 'design' ? `Start a design session: ${title}.` : `Start the mock interview: ${title}.`)
      }} />
      {needsLogin && (
        <div data-testid="login-banner" style={{ padding: '6px 10px', background: '#fff3bf', color: '#5c3c00', fontSize: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
          Claude isn't logged in. Click the terminal below and type <code>/login</code> (uses your Claude subscription).
          <button onClick={() => setNeedsLogin(false)} style={{ marginLeft: 'auto', border: 0, background: 'transparent', cursor: 'pointer' }}>✕</button>
        </div>
      )}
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

const MODE_LABEL: Record<Mode, string> = { free: 'Free', learn: 'Learn', design: 'Design', mock: 'Mock' }
const MODE_HELP: Record<Mode, string> = {
  free: 'Ask anything about the canvas.',
  learn: 'Claude teaches the problem step by step on its own diagram; you answer first, then it explains.',
  design: 'You design it stage by stage on your own canvas; Claude scribes what you say and gives hints only when needed.',
  mock: 'A timed interview: you draw and drive; Claude only asks questions. Hints are limited.',
}

/** Mode + problem + Start, and the live session readout (stage, hints, clock). */
function SessionBar({ dark, onStart }: { dark: boolean; onStart: (m: Mode, problem: string | undefined, title: string) => void }) {
  const ui = dark ? CHROME.dark : CHROME.light
  const { session, problems, floor, error } = useValue('session', () => session$.get(), [])
  const [mode, setMode] = useState<Mode>(session.mode === 'free' ? 'learn' : session.mode)
  const [pid, setPid] = useState<string>(session.problem ?? '')
  const problem = pid || problems[0]?.id || ''
  const title = problems.find((p) => p.id === problem)?.title ?? problem
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const active = session.mode !== 'free' && session.problem
  const minutes = problems.find((p) => p.id === session.problem)?.minutes
  const sec = session.startedAt ? Math.max(0, Math.floor((now - Date.parse(session.startedAt)) / 1000)) : 0
  const clock = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
  const sel = { background: 'transparent', color: ui.text, border: `1px solid ${ui.border}`, borderRadius: 6, font: 'inherit', fontSize: 12, padding: '3px 6px' }
  return (
    <div data-testid="session-bar" style={{ padding: '8px 10px', borderBottom: `1px solid ${ui.border}`, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <div role="tablist" style={{ display: 'flex', border: `1px solid ${ui.border}`, borderRadius: 8, overflow: 'hidden' }}>
          {(['learn', 'design', 'mock'] as Mode[]).map((m) => (
            <button key={m} data-testid={`mode-${m}`} role="tab" aria-selected={mode === m} title={MODE_HELP[m]} onClick={() => setMode(m)} style={{
              border: 0, padding: '4px 10px', font: 'inherit', fontSize: 12, cursor: 'pointer',
              background: mode === m ? '#1971c2' : 'transparent', color: mode === m ? '#fff' : ui.text,
            }}>{MODE_LABEL[m]}</button>
          ))}
        </div>
        <select data-testid="problem-picker" value={problem} onChange={(e) => setPid(e.target.value)} style={{ ...sel, flex: 1, minWidth: 140 }}>
          {problems.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
        <button data-testid="session-start" disabled={!problem} onClick={() => onStart(mode, problem, title)} style={{ background: '#2f9e44', color: '#fff', border: 0, borderRadius: 8, padding: '4px 12px', font: 'inherit', fontSize: 12, cursor: 'pointer' }}>Start</button>
        {active && <button data-testid="session-end" title="Back to free mode" onClick={() => onStart('free', undefined, '')} style={{ ...sel, cursor: 'pointer' }}>End</button>}
      </div>
      <div data-testid="session-status" style={{ fontSize: 11, color: ui.muted }}>
        {active
          ? <>● <b style={{ color: ui.text }}>{MODE_LABEL[session.mode]}</b> · {problems.find((p) => p.id === session.problem)?.title}
            {session.stage && <> · stage <b style={{ color: ui.text }}>{session.stage}</b></>}
            {session.mode !== 'learn' && <> · {clock}{session.mode === 'mock' && minutes ? ` / ${minutes}:00` : ''}</>}
            {' '}· hints {session.hints} (floor: {floor})</>
          : MODE_HELP[mode]}
        {error && <span style={{ color: '#c92a2a' }}> · {error}</span>}
      </div>
    </div>
  )
}
