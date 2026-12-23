// Startup safety + graceful shutdown (spawns real server processes on spare ports).  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, fork } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VALID_SECRET = 'a'.repeat(16) + 'b'.repeat(16) + 'c'.repeat(16); // test-only value, never used outside this process

function runUntilExit(env, ms = 15000) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['src/index.js'], { cwd: serverDir, env: { ...process.env, PORT: '5091', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const t = setTimeout(() => { p.kill(); resolve({ code: 'still-running', out }); }, ms);
    p.on('exit', (code) => { clearTimeout(t); resolve({ code, out }); });
  });
}

test('refuses to start with a short JWT secret', async () => {
  const r = await runUntilExit({ JWT_SECRET: 'short' });
  assert.equal(r.code, 1); assert.match(r.out, /JWT_SECRET is missing, too short/);
});
test('refuses to start with a CHANGE_ME placeholder JWT secret', async () => {
  const r = await runUntilExit({ JWT_SECRET: 'CHANGE_ME_generate_a_long_random_secret_value_here' });
  assert.equal(r.code, 1);
});
test('production refuses plain-http public URL', async () => {
  const r = await runUntilExit({ NODE_ENV: 'production', JWT_SECRET: VALID_SECRET, APP_URL: 'http://www.example.com', CLIENT_URL: '' });
  assert.equal(r.code, 1); assert.match(r.out, /must use https/);
});
test('production refuses missing MONGO_URI', async () => {
  const r = await runUntilExit({ NODE_ENV: 'production', JWT_SECRET: VALID_SECRET, APP_URL: 'https://www.example.com', MONGO_URI: '' });
  assert.equal(r.code, 1); assert.match(r.out, /MONGO_URI is not set/);
});

test('graceful shutdown: finishes cleanly on the shutdown signal', async () => {
  const child = fork('src/index.js', [], {
    cwd: serverDir, execArgv: ['--import', './src/instrument.js'], silent: true,
    env: { ...process.env, PORT: '5092', NODE_ENV: 'development', SENTRY_DSN: '' }
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 300));
    try { if ((await fetch('http://127.0.0.1:5092/api/health/ready')).ok) break; } catch { /* starting */ }
  }
  const exit = new Promise((resolve) => child.on('exit', resolve));
  child.send('shutdown');
  const code = await exit;
  assert.equal(code, 0, out.slice(-500));
  assert.match(out, /\[shutdown\] closed cleanly/);
  await assert.rejects(fetch('http://127.0.0.1:5092/api/health'), 'port should be closed after shutdown');
});
