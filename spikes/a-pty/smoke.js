// Spike (a) smoke test: can node-pty spawn a process with a real TTY on this machine?
const pty = require('node-pty');
const p = pty.spawn('/bin/zsh', ['-c', 'echo PTY_OK; tty'], {
  name: 'xterm-256color', cols: 80, rows: 24, cwd: process.cwd(), env: process.env,
});
let out = '';
p.onData((d) => (out += d));
p.onExit((e) => console.log(JSON.stringify(out), 'exit', e.exitCode));
