import { checkCampaigns } from './campaign-cases.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const apiRoot = fileURLToPath(new URL('../', import.meta.url));
async function freePort() {
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

test('Account isolation, notebook history, campaign version conflicts, scientific records and persistence', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'pharmacraft-api-'));
  const port = await freePort();
  const external = process.env.TEST_API_URL;
  const base = external || 'http://127.0.0.1:' + port + '/api';
  let server,
    close,
    output = '';
  async function start() {
    if (external) return;
    server = spawn(process.execPath, ['build/main.js'], {
      cwd: apiRoot,
      env: {
        ...process.env,
        API_PORT: String(port),
        SQLITE_PATH: join(folder, 'qa.sqlite'),
        DATABASE_URL: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    close = once(server, 'exit');
    server.stdout.on('data', (chunk) => {
      output += chunk;
    });
    server.stderr.on('data', (chunk) => {
      output += chunk;
    });
    for (let attempt = 0; attempt < 100; attempt++) {
      if (server.exitCode !== null) throw Error(output);
      try {
        if ((await fetch(base + '/auth/me')).ok) return;
      } catch {}
      await wait(75);
    }
    throw Error('API startup timed out. ' + output);
  }
  async function stop() {
    if (!server || server.exitCode !== null || server.signalCode !== null) return;
    server.kill('SIGTERM');
    await close;
  }
  async function req(path, method = 'GET', body, cookie) {
    const res = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(cookie ? { cookie } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return {
      status: res.status,
      body: await res.json(),
      cookie: res.headers.get('set-cookie')?.split(';')[0],
    };
  }
  try {
    await start();
    assert.equal((await req('/auth/me')).body.user, null);
    assert.equal((await req('/projects')).status, 401);
    const email = 'qa-' + randomUUID() + '@example.org',
      password = 'Test password 89';
    const cr = await req('/auth/register', 'POST', { email, password });
    assert.equal(cr.status, 201);
    const cookie = cr.cookie;
    assert.equal((await req('/auth/me', 'GET', undefined, cookie)).body.user.email, email);
    assert.equal((await req('/auth/register', 'POST', { email, password })).status, 409);
    const idempotency = randomUUID();
    const newProject = {
      drugId: 'paracetamol',
      name: 'OH to Cl',
      snapshot: { smiles: 'CC(=O)Nc1ccc(Cl)cc1' },
      requestId: idempotency,
    };
    const [p, retry] = await Promise.all([
      req('/projects', 'POST', newProject, cookie),
      req('/projects', 'POST', newProject, cookie),
    ]);
    assert.equal(p.status, 201);
    assert.equal(retry.body.revision.id, p.body.revision.id);
    const path = '/projects/' + p.body.project.id;
    const another = await req('/auth/register', 'POST', {
      email: 'other-' + randomUUID() + '@example.org',
      password,
    });
    for (const [method, suffix, body] of [
      ['GET', ''],
      ['POST', '/revisions', { snapshot: { a: 1 } }],
      ['DELETE', ''],
    ]) {
      assert.equal((await req(path + suffix, method, body, another.cookie)).status, 404);
    }
    assert.deepEqual((await req('/projects', 'GET', undefined, another.cookie)).body.projects, []);
    const edits = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        req(path + '/revisions', 'POST', { snapshot: { step: i }, requestId: 'edit-' + i }, cookie),
      ),
    );
    assert.ok(edits.every((e) => e.status === 201));
    const repeated = await req(
      path + '/revisions',
      'POST',
      { snapshot: { step: 1 }, requestId: 'edit-1' },
      cookie,
    );
    assert.equal(repeated.body.revision.id, edits[1].body.revision.id);
    const detail = (await req(path, 'GET', undefined, cookie)).body;
    assert.equal(detail.project.revisionCount, 7);
    assert.equal(detail.revisions[0].snapshot.smiles, newProject.snapshot.smiles);
    assert.equal(new Set(detail.revisions.map((r) => r.id)).size, 7);
    const campaignTest = await checkCampaigns(req, cookie, another.cookie);
    if (!external) {
      await stop();
      await start();
    }
    assert.deepEqual((await req(campaignTest.path, 'GET', undefined, cookie)).body, campaignTest.head);
    assert.deepEqual((await req(path, 'GET', undefined, cookie)).body, detail);
    assert.equal((await req('/auth/logout', 'POST', {}, cookie)).status, 200);
    assert.equal((await req('/projects', 'GET', undefined, cookie)).status, 401);
    assert.equal((await req('/auth/login', 'POST', { email, password: 'wrong password' })).status, 401);
    const login = await req('/auth/login', 'POST', { email, password });
    assert.equal(login.status, 200);
    assert.equal(
      (await req('/projects', 'GET', undefined, login.cookie)).body.projects[0].id,
      p.body.project.id,
    );
    assert.equal((await req(path, 'DELETE', undefined, login.cookie)).status, 200);
    assert.equal((await req(path, 'GET', undefined, login.cookie)).status, 404);
  } finally {
    await stop();
    await rm(folder, { recursive: true, force: true });
  }
});
