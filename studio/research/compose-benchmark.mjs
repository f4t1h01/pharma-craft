import { writeFileSync } from 'node:fs';
import { cpus, totalmem, arch, release } from 'node:os';
import { performance } from 'node:perf_hooks';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const base = (process.env.BENCH_API_URL || 'http://127.0.0.1:8080/api').replace(/\/$/, '');
const project = process.env.COMPOSE_PROJECT_NAME || 'pharmacraft-studio';
const origin = new URL(base);
if (!['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))
  throw Error('Run the benchmark on the same host as Docker using a loopback URL.');
const output =
  process.env.BENCH_OUTPUT || fileURLToPath(new URL('./compose-benchmark.json', import.meta.url));
const summary = (calls) => {
  const values = calls.map((c) => c.ms).sort((a, b) => a - b);
  const q = (p) => Number(values[Math.ceil(values.length * p) - 1].toFixed(3));
  return {
    count: calls.length,
    p50ms: q(0.5),
    p95ms: q(0.95),
    maxMs: q(1),
    errors: calls.filter((c) => !c.ok).length,
  };
};
const library = await (await fetch(base + '/drugs')).json();
if (library.length !== 40) throw new Error('Expected 40 reference structures');
function body(kind, index) {
  return kind === 'analyze'
    ? { smiles: library[index].smiles }
    : { original: library[index].smiles, modified: library[(index + 1) % library.length].smiles };
}
async function request(kind, idx) {
  const start = performance.now(),
    response = await fetch(base + '/' + kind, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body(kind, idx)),
    });
  const data = await response.json();
  const ok =
    response.ok &&
    (kind === 'analyze' ? typeof data.formula === 'string' : typeof data.similarity === 'number');
  return { kind, idx, status: response.status, ok, ms: performance.now() - start };
}
const started = new Date().toISOString(),
  priming = [],
  calls = [];
for (let index = 0; index < 40; index++)
  for (const kind of ['analyze', 'compare']) priming.push(await request(kind, index));
const start = performance.now();
for (let i = 0; i < 1000; i++)
  for (const kind of ['analyze', 'compare']) calls.push(await request(kind, i % 40));
const elapsed = performance.now() - start;
const limits = ['web', 'api', 'chem', 'db'].map((service) => {
  const name = project + '-' + service + '-1';
  const [bytes, nanoCpus] = execFileSync(
    'docker',
    ['inspect', '--format', '{{.HostConfig.Memory}} {{.HostConfig.NanoCpus}}', name],
    { encoding: 'utf8' },
  )
    .trim()
    .split(' ')
    .map(Number);
  return { service, memoryLimitBytes: bytes, nanoCpus };
});
const [vmMem, vmCpus] = execFileSync('docker', ['info', '--format', '{{.MemTotal}} {{.NCPU}}'], {
  encoding: 'utf8',
})
  .trim()
  .split(' ')
  .map(Number);
const result = {
  measuredUtc: started,
  base,
  concurrency: 1,
  client: {
    node: process.version,
    platform: process.platform,
    arch: arch(),
    kernel: release(),
    cpu: cpus()[0].model,
    physicalMemoryBytes: totalmem(),
  },
  dockerVM: { memoryBytes: vmMem, cpus: vmCpus },
  limits,
  scope:
    'Client loopback via nginx -> NestJS -> FastAPI/RDKit. PostgreSQL is up with the stack, chemistry endpoints do not query it. HTTP connection reuse, JSON body parse included. 40 reference structures and 40 neighboring structure pairs, ordered by catalog. 80 warm-up calls; measurements of 1000 analyze + 1000 compare interleaved, one outstanding request, cached inputs. Priming started against a running instance and is not a cold-start test.',
  priming: summary(priming),
  analyze: summary(calls.filter((c) => c.kind === 'analyze')),
  compare: summary(calls.filter((c) => c.kind === 'compare')),
  combined: summary(calls),
  measuredTotalMs: Math.round(elapsed),
  rps: Number(((calls.length * 1000) / elapsed).toFixed(2)),
};
writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
if (process.env.BENCH_RAW_CSV)
  writeFileSync(
    process.env.BENCH_RAW_CSV,
    'kind,catalogIndex,status,ms\n' +
      calls.map((c) => [c.kind, c.idx, c.status, c.ms.toFixed(3)].join(',')).join('\n') +
      '\n',
  );
console.log(JSON.stringify(result));
if (result.combined.errors || result.priming.errors) process.exitCode = 1;
