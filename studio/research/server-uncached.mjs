// Cache-miss latency: every request carries a structure the engine has not seen, so
// RDKit parsing, descriptors, PAINS, 2D/3D depiction all run. Input: the ESOL CSV.
// Usage on the host: node research/server-uncached.mjs research/solubility/delaney-processed.csv
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const base = (process.env.BENCH_API_URL || 'http://127.0.0.1:70/api').replace(/\/$/, '');
const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').slice(1);
const smiles = [...new Set(rows.map((r) => r.split(',').at(-1).trim()))].slice(0, Number(process.env.N || 500));
const calls = [];
for (const s of smiles) {
  const t = performance.now();
  const r = await fetch(base + '/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ smiles: s }) });
  await r.json();
  calls.push({ status: r.status, ms: performance.now() - t });
}
const ok = calls.filter((c) => c.status === 200).map((c) => c.ms).sort((a, b) => a - b);
const q = (p) => +ok[Math.max(0, Math.ceil(ok.length * p) - 1)].toFixed(2);
const result = { measuredUtc: new Date().toISOString(), requests: calls.length, ok: ok.length,
  rejected4xx: calls.filter((c) => c.status >= 400 && c.status < 500).length,
  errors5xx: calls.filter((c) => c.status >= 500).length,
  p50ms: q(0.5), p95ms: q(0.95), p99ms: q(0.99), maxMs: q(1) };
writeFileSync(process.env.BENCH_OUTPUT || 'server-uncached.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
