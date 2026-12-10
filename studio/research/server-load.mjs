// Load test on the deployment host: a sequential baseline (same protocol as
// compose-benchmark.mjs) followed by a concurrency sweep. Container memory and CPU are
// sampled with `docker stats` during every step, and the server-side telemetry is read
// at the end, so client and server views of latency can be compared.
// Usage on the host: node research/server-load.mjs  (BENCH_API_URL, BENCH_OUTPUT optional)
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { arch, cpus, release, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';

const run = promisify(execFile);
const base = (process.env.BENCH_API_URL || 'http://127.0.0.1:70/api').replace(/\/$/, '');
const project = process.env.COMPOSE_PROJECT_NAME || 'pharmacraft';
const output = process.env.BENCH_OUTPUT || 'server-load.json';
const LEVELS = (process.env.BENCH_LEVELS || '1,2,4,8,16,32').split(',').map(Number);
const PER_LEVEL = Number(process.env.BENCH_PER_LEVEL || 1000);
const SEQUENTIAL = Number(process.env.BENCH_SEQUENTIAL || 1000);

const quantile = (sorted, p) => +sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)].toFixed(3);
const summary = (calls) => {
  const v = calls.map((c) => c.ms).sort((a, b) => a - b);
  return {
    count: calls.length,
    p50ms: quantile(v, 0.5),
    p95ms: quantile(v, 0.95),
    p99ms: quantile(v, 0.99),
    maxMs: quantile(v, 1),
    errors: calls.filter((c) => !c.ok).length,
  };
};

const library = await (await fetch(base + '/drugs')).json();
const body = (kind, i) =>
  kind === 'analyze'
    ? { smiles: library[i % library.length].smiles }
    : { original: library[i % library.length].smiles, modified: library[(i + 1) % library.length].smiles };

async function call(kind, i) {
  const start = performance.now();
  try {
    const res = await fetch(`${base}/${kind}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body(kind, i)),
    });
    const data = await res.json();
    const ok = res.ok && (kind === 'analyze' ? typeof data.formula === 'string' : typeof data.similarity === 'number');
    return { kind, ok, status: res.status, ms: performance.now() - start };
  } catch {
    return { kind, ok: false, status: 0, ms: performance.now() - start };
  }
}

const parseBytes = (s) => {
  const m = /([\d.]+)\s*([KMG]i?B|B)/.exec(s);
  if (!m) return null;
  const unit = { B: 1, KiB: 1024, MiB: 1048576, GiB: 1073741824, KB: 1e3, MB: 1e6, GB: 1e9 }[m[2]];
  return Math.round(Number(m[1]) * unit);
};

// docker stats takes ~1-2 s per sample, so it runs in its own loop beside the load.
function sampler() {
  const samples = [];
  let stop = false;
  const loop = (async () => {
    while (!stop) {
      try {
        const { stdout } = await run('docker', ['stats', '--no-stream', '--format', '{{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}']);
        for (const line of stdout.trim().split('\n')) {
          const [name, mem, cpu] = line.split('\t');
          if (name.startsWith(project + '-')) samples.push({ service: name.slice(project.length + 1).replace(/-1$/, ''), memBytes: parseBytes(mem.split('/')[0]), cpuPct: parseFloat(cpu) });
        }
      } catch {}
    }
  })();
  return async () => {
    stop = true;
    await loop;
    const out = {};
    for (const s of samples) {
      const o = (out[s.service] ??= { samples: 0, peakMemBytes: 0, peakCpuPct: 0, meanCpuPct: 0 });
      o.samples++;
      o.peakMemBytes = Math.max(o.peakMemBytes, s.memBytes || 0);
      o.peakCpuPct = Math.max(o.peakCpuPct, s.cpuPct || 0);
      o.meanCpuPct += s.cpuPct || 0;
    }
    for (const o of Object.values(out)) o.meanCpuPct = +(o.meanCpuPct / o.samples).toFixed(1);
    return out;
  };
}

async function step(concurrency, total) {
  const calls = [];
  let next = 0;
  const stopSampler = sampler();
  const start = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < total) {
        const i = next++;
        calls.push(await call(i % 2 ? 'compare' : 'analyze', i >> 1));
      }
    }),
  );
  const elapsed = performance.now() - start;
  const containers = await stopSampler();
  return {
    concurrency,
    rps: +((calls.length * 1000) / elapsed).toFixed(1),
    analyze: summary(calls.filter((c) => c.kind === 'analyze')),
    compare: summary(calls.filter((c) => c.kind === 'compare')),
    combined: summary(calls),
    containers,
  };
}

const started = new Date().toISOString();
for (let i = 0; i < 80; i++) await call(i % 2 ? 'compare' : 'analyze', i >> 1); // warm-up
const sequential = await step(1, SEQUENTIAL * 2);
const sweep = [];
for (const c of LEVELS) {
  sweep.push(await step(c, PER_LEVEL));
  console.error(`c=${c} rps=${sweep.at(-1).rps} p95=${sweep.at(-1).combined.p95ms}`);
}
// Invalid input must come back as a 4xx, never take the service down.
const invalid = await Promise.all(
  ['C1CC', 'not-a-smiles', 'C(C)(C)(C)(C)C', ''].map(async (smiles) => {
    const r = await fetch(base + '/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ smiles }) });
    return { smiles, status: r.status };
  }),
);
const limits = {};
for (const s of ['web', 'api', 'chem']) {
  const { stdout } = await run('docker', ['inspect', '--format', '{{.HostConfig.Memory}}', `${project}-${s}-1`]);
  limits[s] = Number(stdout.trim());
}
const telemetry = await (await fetch(base + '/telemetry')).json();
const result = {
  measuredUtc: started,
  base,
  host: { node: process.version, arch: arch(), kernel: release(), cpu: cpus()[0].model, cores: cpus().length, memoryBytes: totalmem() },
  memoryLimitsBytes: limits,
  scope:
    'Loopback on the deployment host: nginx -> NestJS -> FastAPI/RDKit. 40 reference drugs, analyze and compare interleaved, 80 warm-up calls. Sequential step = one outstanding request; sweep = N concurrent clients, ' +
    PER_LEVEL +
    ' requests per level. The production instance kept serving users during the run.',
  sequential,
  sweep,
  invalidInputs: invalid,
  serverTelemetry: telemetry,
};
writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ sequential: sequential.combined, sweep: sweep.map((s) => [s.concurrency, s.rps, s.combined.p95ms, s.combined.errors]) }));
