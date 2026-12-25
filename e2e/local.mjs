// This harness targets only the dedicated, loopback-only Supabase stack.
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import { parseEnv } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const origin = 'http://127.0.0.1:3737';
const command = process.argv[1] === fileURLToPath(import.meta.url) ? process.argv[2] : undefined;
const development = command === 'dev' || command === 'stop-dev';
const devOrigin = 'http://127.0.0.1:3001';
const stack = 'freshloop-e2e';
const runtime = process.env.FRESHLOOP_TEST_RUNTIME || (development ? 'native' : 'docker');
assert.ok(['native', 'docker'].includes(runtime), 'Choose docker or native for FRESHLOOP_TEST_RUNTIME');
const bin = resolve(root, 'e2e/node_modules/.bin/supabase');
// Keep linked-project, SMTP and stack overrides out of the disposable test environment.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('SUPABASE_')));
env.SUPABASE_TELEMETRY_DISABLED = '1';
env.SUPABASE_STACK = (development ? 'freshloop-dev' : stack) + '-' + runtime;
env.NEXT_TELEMETRY_DISABLED = '1';
const config = JSON.parse(readFileSync(resolve(root, 'supabase/config.jsonc'), 'utf8'));
assert.equal(config.project_id, stack);
assert.equal(config.auth.site_url, origin);
assert.ok(config.auth.additional_redirect_urls.includes(devOrigin + '/auth/callback'));
assert.equal(config.experimental.stack.enabled, true);
assert.equal(config.auth.email.enable_confirmations, true);
assert.equal(config.local_smtp.enabled, true);
assert.ok(!config.auth.email.smtp?.enabled);
assert.ok(!env.DOCKER_HOST || env.DOCKER_HOST.startsWith('unix://'), 'Use a local Docker context');
const cli = (args) =>
  execFileSync(bin, args, { cwd: root, env, encoding: 'utf8', maxBuffer: 1024 * 1024 * 10 });
const docker = (args) => execFileSync('docker', args, { cwd: root, encoding: 'utf8' }).trim();

function checkLocal() {
  if (runtime === 'native') return;
  assert.ok(docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']).startsWith('unix://'));
}
export function settings() {
  checkLocal();
  const raw = cli(['stack', 'status', '--env']).trim();
  const info = raw.startsWith('{') ? JSON.parse(raw) : parseEnv(raw);
  const api = info.API_URL,
    inbox = info.MAILPIT_URL;
  for (const value of [api, inbox]) assert.match(value, /^http:\/\/127\.0\.0\.1:\d+$/);
  const db = new URL(info.DB_URL);
  assert.ok(
    db.hostname === '127.0.0.1' && db.port && db.protocol === 'postgresql:' && db.pathname === '/postgres'
  );
  const key = info.PUBLISHABLE_KEY;
  assert.ok(key?.startsWith('sb_publishable_'));
  return {
    api,
    inbox,
    db: info.DB_URL,
    key,
    appEnv: {
      ...env,
      NEXT_PUBLIC_SUPABASE_URL: api,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: '',
      NEXT_PUBLIC_APP_URL: development ? devOrigin : origin,
      FRESHLOOP_LOCAL_INBOX: development ? inbox : '',
      NEXT_PUBLIC_DEMO_MODE: 'false',
      FRESHLOOP_ENABLE_GEMINI: 'false',
      GEMINI_API_KEY: '',
    },
  };
}

function start() {
  if (!existsSync(bin)) throw new Error('Run npm ci --prefix e2e first to install the local Supabase CLI.');
  checkLocal();
  console.log('Starting local Supabase. Initial downloads may take several minutes.');
  const run = (args) => execFileSync(bin, args, { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
  run([
    'stack',
    'start',
    '--runtime',
    runtime,
    '--exclude',
    'realtime,storage,functions,studio,analytics,pooler',
    '--preparation',
    'on-demand',
    '--eager',
  ]);
  const target = settings();
  run(['migration', 'up']);
  console.log('Local Supabase is ready.');
  return target;
}

export function serve(appEnv) {
  return spawn(
    process.execPath,
    ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '3737'],
    { cwd: root, env: appEnv, stdio: 'inherit' }
  );
}
export function build(appEnv) {
  execFileSync('npm', ['run', 'build'], { cwd: root, env: appEnv, stdio: 'inherit' });
}
if (command) {
  switch (command) {
    case 'dev': {
      const { appEnv, inbox } = start();
      console.log('Local accounts only. Open confirmation emails at ' + inbox);
      const site = new URL(devOrigin);
      const server = spawn(
        process.execPath,
        ['node_modules/next/dist/bin/next', 'dev', '--hostname', site.hostname, '--port', site.port],
        { cwd: root, env: appEnv, stdio: 'inherit' }
      );
      for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.kill(signal));
      server.on('exit', (code) => {
        process.exitCode = code ?? 0;
      });
      break;
    }
    case 'start':
      start();
      break;
    case 'stop-dev':
    case 'stop':
      checkLocal();
      cli(['stack', 'stop']);
      console.log('Local Supabase stopped. Data retained.');
      break;
    case 'preview': {
      const { appEnv } = settings();
      build(appEnv);
      const server = serve(appEnv);
      for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.kill(signal));
      break;
    }
    default:
      throw new Error('Choose start, stop or preview.');
  }
}
