// Outgoing mail through the host's sendmail. Callers must pass an address that auth.js has validated.
const { spawn } = require('node:child_process');

module.exports = ({ from, command = '/usr/sbin/sendmail' }) => ({ to, subject, text }) => new Promise((resolve, reject) => {
  const child = spawn(command, ['-t', '-i', '-f', from], { stdio: ['pipe', 'ignore', 'inherit'] });
  child.on('error', reject);
  child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`sendmail exited with ${code}`))));
  child.stdin.on('error', () => {});          // reported by 'close'
  child.stdin.end([
    `From: Lane 12 <${from}>`, `To: ${to}`, `Subject: ${subject}`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Auto-Submitted: auto-generated',
    '', text, '',
  ].join('\n'));
});
