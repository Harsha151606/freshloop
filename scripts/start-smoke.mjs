import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const server = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '3737'],
  { stdio: 'inherit' }
);
try {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw new Error('Next.js did not start');
    try {
      const response = await fetch('http://127.0.0.1:3737/', { method: 'HEAD' });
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
  await import('./smoke.mjs');
} finally {
  if (server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
}
