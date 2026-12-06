// Self-test for spike (b) logic, with /bin/cat standing in for claude (echoes whatever is injected).
// Usage: node selftest.js   — asserts that asks are queued while busy/dialog and injected only when idle.
const { spawn } = require('child_process');
const path = require('path');
const WebSocket = require('ws');

const PORT = 4399;
const base = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env: { ...process.env, CLAUDE_BIN: '/bin/cat', STUDIO_PORT: String(PORT) }, stdio: 'pipe' });
  srv.stdout.on('data', (d) => process.stdout.write('  srv| ' + d));
  process.on('exit', () => srv.kill());
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/'); break; } catch { await sleep(100); } }
  let out = '';
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  ws.on('message', (m) => { const x = JSON.parse(m); if (x.type === 'out') out += x.data; });
  await sleep(200);

  const results = [];
  const check = (name, ok) => { results.push([name, ok]); console.log(ok ? 'PASS' : 'FAIL', name); };

  await post('/hook/SessionStart', {});
  await post('/hook/UserPromptSubmit', { prompt: 'long task' }); // busy
  await post('/ask', { text: 'Q1 while busy' });
  await sleep(2000);
  check('ask while busy is NOT injected', !out.includes('Q1 while busy'));

  await post('/hook/Notification', { notification_type: 'permission_prompt' }); // dialog
  await post('/ask', { text: 'Q2 while dialog' });
  await sleep(2000);
  check('ask while permission dialog is NOT injected', !out.includes('Q1') && !out.includes('Q2'));

  const r = await post('/hook/UserPromptSubmit', {});
  check('UserPromptSubmit returns canvas context', /\[canvas: L1-master · step 4 · node "queue"/.test(r.hookSpecificOutput?.additionalContext || ''));

  await post('/hook/PostToolUse', {}); // dialog closed, still busy
  await post('/hook/Stop', {});        // idle → drain
  await sleep(2500);
  check('after Stop, first queued ask injected', out.includes('Q1 while busy'));
  check('second ask waits for the next idle', !out.includes('Q2 while dialog'));
  check('injected with bracketed paste', out.includes('\x1b[200~Q1 while busy\x1b[201~') || out.includes('^[[200~Q1'));

  await post('/hook/Stop', {});
  await sleep(2500);
  check('after next Stop, second ask injected', out.includes('Q2 while dialog'));

  ws.close(); srv.kill();
  const failed = results.filter(([, ok]) => !ok).length;
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
