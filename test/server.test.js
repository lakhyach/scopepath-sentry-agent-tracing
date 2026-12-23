import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const port = 4200 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
let server;

before(async () => {
  server = spawn(process.execPath, ['--import', './instrument.mjs', 'server.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), SENTRY_DSN: 'http://test-public-key@127.0.0.1/1' },
    stdio: 'ignore',
  });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Test server exited with ${server.exitCode}`);
    try { if ((await fetch(`${base}/api/latest`)).ok) return; } catch { /* wait for listener */ }
    await delay(100);
  }
  throw new Error('Test server did not become ready.');
});

after(() => { server?.kill(); });

test('serves the app and its matching favicon', async () => {
  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(await page.text(), /ScopePath/);
  const icon = await fetch(`${base}/favicon.ico`);
  assert.equal(icon.status, 200);
  assert.match(icon.headers.get('content-type'), /image\/svg\+xml/);
});

test('health reports model and telemetry readiness without exposing the DSN', async () => {
  const response = await fetch(`${base}/api/health`);
  const health = await response.json();
  assert.equal(response.status, 200);
  assert.equal(health.app, 'ScopePath');
  assert.equal(health.sentryConfigured, true);
  assert.equal(Object.hasOwn(health, 'dsn'), false);
});

test('rejects unsupported review payloads safely', async () => {
  const wrongType = await fetch(`${base}/api/run`, { method: 'POST', body: 'x' });
  assert.equal(wrongType.status, 415);
  const badMode = await fetch(`${base}/api/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"mode":"grant"}' });
  assert.equal(badMode.status, 400);
  assert.match((await badMode.json()).error, /baseline or effective/);
  const badJson = await fetch(`${base}/api/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
  assert.equal(badJson.status, 400);
});

test('rejects traversal and unknown API routes', async () => {
  assert.equal((await fetch(`${base}/..%2Fpackage.json`)).status, 403);
  assert.equal((await fetch(`${base}/api/not-a-route`)).status, 404);
});
