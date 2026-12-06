// Spike (a)+(b): run the unmodified `claude` CLI in a PTY, stream it to xterm.js in the browser,
// and inject "Ask" text ONLY when hooks say the session is idle (never into a dialog).
// Throwaway code — findings go to ../SPIKES.md.
const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const pty = require('node-pty');

const PORT = Number(process.env.STUDIO_PORT || 4317);
const CLAUDE_BIN = process.env.CLAUDE_BIN || path.join(process.env.HOME, '.local/bin/claude');
const WORKSPACE = path.join(__dirname, 'workspace');
const HOOK_LOG = path.join(__dirname, 'hook-events.log');
const QUIET_MS = 1500; // PTY must be quiet this long before we inject (spinner animates while busy)

// ---------- session state (driven by hooks) ----------
// idle → busy (UserPromptSubmit) → dialog (permission/AskUserQuestion) → busy (PostToolUse) → idle (Stop)
let state = 'starting';
let lastOutputAt = Date.now();
const queue = [];
const sockets = new Set();

function broadcast(msg) {
  const s = JSON.stringify(msg);
  for (const ws of sockets) if (ws.readyState === 1) ws.send(s);
}
// Server-side events go into the hook log too (ev starts with "_"), so check-run.mjs can grade spike (b).
const logEvent = (ev, body) => fs.appendFileSync(HOOK_LOG, JSON.stringify({ t: new Date().toISOString(), ev, body }) + '\n');
function setState(next, why) {
  if (state === next) return;
  state = next;
  console.log(`[state] ${next}  (${why})`);
  logEvent('_state', { state: next, why });
  broadcast({ type: 'state', state, queue: queue.length, why });
  drainSoon();
}

// ---------- PTY running real claude ----------
function childEnv() {
  const env = { ...process.env, STUDIO_PORT: String(PORT), TERM: 'xterm-256color', COLORTERM: 'truecolor' };
  // Never let the child fall back to API-key billing, and don't look like a nested Claude Code session.
  for (const k of Object.keys(env)) {
    if (k === 'ANTHROPIC_API_KEY' || k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_')) delete env[k];
  }
  return env;
}

const term = pty.spawn(CLAUDE_BIN, [], {
  name: 'xterm-256color', cols: 120, rows: 36, cwd: WORKSPACE, env: childEnv(),
});
let scrollback = '';
term.onData((d) => {
  lastOutputAt = Date.now();
  scrollback = (scrollback + d).slice(-200_000);
  broadcast({ type: 'out', data: d });
});
term.onExit((e) => {
  console.log('[claude exited]', e);
  setState('exited', `exit ${e.exitCode}`);
});

// ---------- injection: idle-only + quiet PTY, bracketed paste ----------
let draining = false;
function drainSoon() { setTimeout(drain, 50); }
async function drain() {
  if (draining) return;
  draining = true;
  try {
    while (queue.length && state === 'idle') {
      const quietFor = Date.now() - lastOutputAt;
      if (quietFor < QUIET_MS) { await sleep(QUIET_MS - quietFor); continue; }
      const text = queue.shift();
      console.log('[inject]', JSON.stringify(text));
      logEvent('_inject', { text, state, quietMs: Date.now() - lastOutputAt });
      // Bracketed paste so multi-line text is one prompt, then Enter separately.
      term.write(`\x1b[200~${text}\x1b[201~`);
      await sleep(150);
      term.write('\r');
      // Optimistically mark busy; UserPromptSubmit hook will confirm.
      setState('busy', 'injected');
    }
  } finally { draining = false; }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- HTTP: static UI + hook endpoint + ask endpoint ----------
const app = express();
app.use(express.json({ limit: '1mb' }));
app.use('/xterm', express.static(path.join(__dirname, 'node_modules/@xterm/xterm')));
app.use('/xterm-fit', express.static(path.join(__dirname, 'node_modules/@xterm/addon-fit')));
app.use(express.static(path.join(__dirname, 'public')));

// Fake canvas selection (spike e uses this to prove context injection works).
let selection = { diagram: 'L1-master', step: 4, node: 'queue', label: 'Kafka', mode: 'Learn' };

app.post('/hook/:event', (req, res) => {
  const ev = req.params.event;
  const body = req.body || {};
  fs.appendFileSync(HOOK_LOG, JSON.stringify({ t: new Date().toISOString(), ev, body }) + '\n');
  broadcast({ type: 'hook', ev, detail: body.notification_type || body.tool_name || body.message || '' });

  switch (ev) {
    case 'SessionStart': setState('idle', 'SessionStart'); break;
    case 'UserPromptSubmit': {
      setState('busy', 'UserPromptSubmit');
      const ctx = `[canvas: ${selection.diagram} · step ${selection.step} · node "${selection.node}" (${selection.label}) · mode ${selection.mode}]`;
      return res.json({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: ctx } });
    }
    case 'PermissionRequest': setState('dialog', 'PermissionRequest'); break;
    case 'Notification': {
      const nt = body.notification_type || '';
      if (/permission|elicitation/.test(nt) || /permission/i.test(body.message || '')) setState('dialog', `Notification:${nt}`);
      else if (nt === 'idle_prompt') setState('idle', 'Notification:idle_prompt');
      break;
    }
    case 'PreToolUse':
      if (body.tool_name === 'AskUserQuestion') setState('dialog', 'AskUserQuestion');
      break;
    case 'PostToolUse': if (state === 'dialog') setState('busy', 'PostToolUse'); break;
    case 'Stop': setState('idle', 'Stop'); break;
    case 'SessionEnd': setState('exited', 'SessionEnd'); break;
  }
  res.json({});
});

app.post('/ask', (req, res) => {
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'empty' });
  queue.push(text);
  logEvent('_ask', { text, state });
  broadcast({ type: 'state', state, queue: queue.length, why: 'queued' });
  drainSoon();
  res.json({ queued: queue.length, state });
});

// Manual override for the spike UI (e.g. after Esc-interrupt, where Stop does not fire).
app.post('/force-idle', (_req, res) => { setState('idle', 'manual'); res.json({ state }); });

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  sockets.add(ws);
  ws.send(JSON.stringify({ type: 'out', data: scrollback }));
  ws.send(JSON.stringify({ type: 'state', state, queue: queue.length, why: 'connect' }));
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.type === 'in') term.write(m.data);           // user keystrokes go straight through
    if (m.type === 'resize' && m.cols && m.rows) term.resize(m.cols, m.rows);
  });
  ws.on('close', () => sockets.delete(ws));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Spike a+b: http://127.0.0.1:${PORT}  (claude: ${CLAUDE_BIN}, cwd: ${WORKSPACE})`);
});
process.on('SIGINT', () => { term.kill(); process.exit(0); });
