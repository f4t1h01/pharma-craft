import { Controller, Get } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { ChemClient } from '../chem/chem.client';

/** Recent samples per route; a fixed ring keeps memory bounded under sustained load. */
const WINDOW = 2000;
const SLOW_MS = 1000;

interface RouteStats {
  count: number;
  errors: number;
  samples: number[];
  next: number;
}

const routes = new Map<string, RouteStats>();
const started = Date.now();
const LOOP_RESOLUTION_MS = 20;
const loopDelay = monitorEventLoopDelay({ resolution: LOOP_RESOLUTION_MS });
loopDelay.enable();

// Ids in paths would create one bucket per project, so they are folded into ":id".
const routeKey = (method: string, url: string) =>
  `${method} ${url
    .split('?')[0]
    .replace(/\/[0-9a-f-]{8,}(?=\/|$)/gi, '/:id')
    .replace(/\/\d+(?=\/|$)/g, '/:n')}`;

export function recordRequest(req: IncomingMessage, res: ServerResponse, next: () => void) {
  const start = performance.now();
  res.on('finish', () => {
    const url = req.url || '/';
    if (url.startsWith('/api/telemetry') || !url.startsWith('/api/')) return;
    const ms = performance.now() - start;
    const key = routeKey(req.method || 'GET', url);
    const stats = routes.get(key) ?? { count: 0, errors: 0, samples: [], next: 0 };
    stats.count++;
    if (res.statusCode >= 500) stats.errors++;
    if (stats.samples.length < WINDOW) stats.samples.push(ms);
    else stats.samples[stats.next] = ms;
    stats.next = (stats.next + 1) % WINDOW;
    routes.set(key, stats);
    // One structured line per failure or slow call: enough to debug without flooding logs.
    if (res.statusCode >= 500 || ms > SLOW_MS)
      console.log(
        JSON.stringify({ t: new Date().toISOString(), route: key, status: res.statusCode, ms: +ms.toFixed(1) }),
      );
  });
  next();
}

const pct = (sorted: number[], p: number) =>
  sorted.length ? +sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)].toFixed(3) : null;

export function apiSnapshot() {
  const memory = process.memoryUsage();
  return {
    service: 'api',
    uptimeS: Math.round((Date.now() - started) / 100) / 10,
    memory: { rssBytes: memory.rss, heapUsedBytes: memory.heapUsed, heapTotalBytes: memory.heapTotal },
    // The histogram samples whole timer intervals, so the sampling resolution is subtracted.
    eventLoopDelayMs: {
      p50: +Math.max(0, loopDelay.percentile(50) / 1e6 - LOOP_RESOLUTION_MS).toFixed(2),
      p99: +Math.max(0, loopDelay.percentile(99) / 1e6 - LOOP_RESOLUTION_MS).toFixed(2),
    },
    window: WINDOW,
    routes: [...routes.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([route, s]) => {
        const sorted = [...s.samples].sort((a, b) => a - b);
        return {
          route,
          count: s.count,
          errors: s.errors,
          p50ms: pct(sorted, 0.5),
          p95ms: pct(sorted, 0.95),
          p99ms: pct(sorted, 0.99),
          maxMs: pct(sorted, 1),
        };
      }),
  };
}

@Controller('telemetry')
export class TelemetryController {
  constructor(private readonly chem: ChemClient) {}

  @Get()
  async snapshot() {
    const chemEngine = await this.chem.request<unknown>('/api/telemetry').catch(() => ({ status: 'down' }));
    return { measuredUtc: new Date().toISOString(), api: apiSnapshot(), chemEngine };
  }
}
