import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function checkCampaigns(req, cookie, otherCookie) {
  const id = randomUUID();
  const csv =
    'name,smiles,study\r\n"Row\nA",CCO,solubility\r\n,,\r\nCaffeine,Cn1cnc2c1c(=O)n(C)c(=O)n2C,solubility';
  const original = {
    schemaVersion: 1,
    sourceCSV: csv,
    filename: 'leads.csv',
    rowCount: 2,
    decisions: { 'row-2': { action: 'queue', note: 'Selected', time: '2026-11-20T10:00:00Z' } },
    price: '12.50',
    currency: 'USD',
    stage: 'Review',
    limits: { mw: '500', logp: '', tpsa: '140' },
    queuedCount: 1,
    audit: [{ event: 'import', actor: 'guest reviewer' }],
    measurements: { a: { value: 5, unit: 'mg/L' } },
    designs: [{ parent: 'leads.csv', source: 'Caffeine' }],
  };
  const metadata = {
    name: 'Candidate workspace',
    owner: 'Lab A',
    study: 'Solubility panel',
    objective: 'Prioritize work',
  };
  const create = { requestId: id, metadata, snapshot: original, note: 'Signed-in baseline' };
  assert.equal((await req('/campaigns')).status, 401);
  const [made, duplicate] = await Promise.all([
    req('/campaigns', 'POST', create, cookie),
    req('/campaigns', 'POST', create, cookie),
  ]);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(duplicate.body.revision.id, made.body.revision.id);
  const { campaign } = made.body;
  assert.equal(campaign.version, 1);
  assert.equal(campaign.rowCount, 2);
  assert.equal(campaign.unitCost, 12.5);
  assert.equal(campaign.queuedCount, 1);
  assert.deepEqual(campaign.metadata, metadata);
  const path = '/campaigns/' + campaign.id;
  const personB = { ...create, requestId: randomUUID() };
  assert.equal((await req(path, 'GET', undefined, otherCookie)).status, 404);
  assert.equal((await req(path + '/revisions/1', 'GET', undefined, otherCookie)).status, 404);
  assert.equal(
    (await req(path + '/revisions', 'POST', { ...personB, expectedVersion: 1 }, otherCookie)).status,
    404,
  );
  assert.deepEqual((await req('/campaigns', 'GET', undefined, otherCookie)).body.campaigns, []);
  const second = {
    expectedVersion: 1,
    requestId: randomUUID(),
    snapshot: { ...original, stage: 'Scheduled', price: 18 },
  };
  const competing = { ...second, requestId: randomUUID(), snapshot: { ...original, stage: 'Imported' } };
  const results = await Promise.all([
    req(path + '/revisions', 'PATCH', second, cookie),
    req(path + '/revisions', 'POST', competing, cookie),
  ]);
  assert.deepEqual(results.map((r) => (r.status === 409 ? 409 : 200)).sort(), [200, 409]);
  const accepted = results.findIndex((r) => r.status !== 409);
  const winner = accepted === 0 ? second : competing;
  assert.equal(results[1 - accepted].body.currentVersion, 2);
  assert.equal(
    (await req(path + '/revisions', 'POST', winner, cookie)).body.revision.id,
    results[accepted].body.revision.id,
  );
  assert.equal(
    (await req(path + '/revisions', 'POST', { ...winner, note: 'different payload' }, cookie)).status,
    409,
  );
  const old = (await req(path + '/revisions/1', 'GET', undefined, cookie)).body.revision;
  assert.deepEqual(old.snapshot, original);
  const restore = {
    ...create,
    requestId: randomUUID(),
    expectedVersion: 2,
    restoredFromVersion: 1,
    note: 'Restore as draft',
  };
  const restored = await req(path + '/revisions', 'POST', restore, cookie);
  assert.equal(restored.status, 201);
  assert.equal(restored.body.revision.version, 3);
  assert.equal(restored.body.revision.restoredFromVersion, 1);
  assert.deepEqual(restored.body.revision.snapshot, old.snapshot);
  const head = await req(path, 'GET', undefined, cookie);
  assert.deepEqual(
    head.body.revisions.map((r) => r.version),
    [3, 2, 1],
  );
  assert.ok(head.body.revisions.every((r) => !('snapshot' in r)));
  assert.deepEqual(head.body.revision.snapshot, original);
  const many = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      req(
        '/campaigns',
        'POST',
        {
          name: 'Bench ' + i,
          requestId: randomUUID(),
          snapshot: { csv: 'name,smiles\nEthanol,CCO', source: 'input.csv', limits: {}, unitCost: null },
        },
        cookie,
      ),
    ),
  );
  assert.ok(many.every((r) => r.status === 201));
  assert.ok((await req('/campaigns', 'GET', undefined, cookie)).body.campaigns.length >= 11);
  const long = 'name,smiles,note\nEthanol,CCO,' + 'a'.repeat(650_000);
  const large = await req(
    '/campaigns',
    'POST',
    { name: 'Large CSV', requestId: randomUUID(), snapshot: { csv: long } },
    cookie,
  );
  assert.equal(large.status, 201, JSON.stringify(large.body).slice(0, 200));
  assert.equal(
    (
      await req(
        '/campaigns',
        'POST',
        {
          ...create,
          requestId: randomUUID(),
          snapshot: { ...original, sourceCSV: 'z'.repeat(2 * 1024 * 1024 + 1) },
        },
        cookie,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await req(
        '/campaigns',
        'POST',
        { ...create, requestId: randomUUID(), snapshot: { ...original, limits: { mw: -4 } } },
        cookie,
      )
    ).status,
    400,
  );
  return { path, head: head.body };
}
