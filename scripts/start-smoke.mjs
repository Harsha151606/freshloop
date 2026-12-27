import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const demo = process.argv.includes('--demo');
const port = demo ? '3187' : '3737';
const server = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', port],
  { stdio: 'inherit' }
);
try {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw new Error('Next.js did not start');
    try {
      const response = await fetch('http://127.0.0.1:' + port + '/', { method: 'HEAD' });
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      /* Wait for the local listener. */
    }
    await delay(250);
  }
  if (!ready) throw new Error('No response from Next.js within 15 seconds');
  if (demo) await import('../e2e/demo.mjs');
  else await import('./smoke.mjs');
} finally {
  if (server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
}
