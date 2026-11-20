import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';

export type Fields = Record<string, unknown>;
export type CampaignMeta = { name: string; owner: string; study: string; objective: string };
export type CampaignSummary = CampaignMeta & {
  stage: string;
  source: string;
  rowCount: number;
  decisionCount: number;
  queuedCount: number;
  protectedCount: number;
  currency: string;
  unitCost: number | null;
};
export const object = (v: unknown): v is Fields => !!v && typeof v === 'object' && !Array.isArray(v);
export function short(value: unknown, max: number, label: string, required = false): string {
  if ((value === undefined || value === null) && !required) return '';
  if (
    typeof value !== 'string' ||
    value.length > max ||
    value.includes('\0') ||
    (required && !value.trim())
  )
    throw new BadRequestException('Invalid ' + label + '.');
  return value.trim();
}
function numeric(v: unknown, label: string, min: number, max: number): number | null {
  if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) return null;
  if (typeof v !== 'string' && typeof v !== 'number')
    throw new BadRequestException('Invalid ' + label + '.');
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new BadRequestException('Invalid ' + label + '.');
  return n;
}
function integer(v: unknown, label: string, fallback: number) {
  if (v === undefined || v === null) return fallback;
  if (!Number.isSafeInteger(v) || Number(v) < 0 || Number(v) > 500)
    throw new BadRequestException('Invalid ' + label + '.');
  return Number(v);
}
// Count non-blank logical CSV records, including line feeds embedded in quoted fields.
function csvRows(csv: string) {
  let quoted = false,
    nonempty = false,
    count = 0;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (c === '"') {
      if (quoted && csv[i + 1] === '"') {
        i++;
        nonempty = true;
      } else quoted = !quoted;
    } else if (!quoted && (c === '\n' || c === '\r')) {
      if (nonempty) count++;
      nonempty = false;
      if (c === '\r' && csv[i + 1] === '\n') i++;
    } else if ((c !== ',' || quoted) && /\S/u.test(c)) nonempty = true;
  }
  if (quoted) throw new BadRequestException('The CSV has an unterminated quoted field.');
  return Math.max(0, count + (nonempty ? 1 : 0) - 1);
}
const actions = new Set(['pending', 'queue', 'hold', 'omit', 'protected', 'historical', 'invalid']);
export function campaignInput(body: unknown, previous?: CampaignMeta) {
  if (!object(body) || !object(body.snapshot))
    throw new BadRequestException('A campaign snapshot is required.');
  const snapshot = body.snapshot;
  if (snapshot.schemaVersion !== undefined && snapshot.schemaVersion !== 1)
    throw new BadRequestException('Unsupported campaign format.');
  const csv = snapshot.csv ?? snapshot.sourceCSV;
  if (typeof csv !== 'string' || csv.includes('\0') || Buffer.byteLength(csv) > 2 * 1024 * 1024)
    throw new BadRequestException('CSV must be at most 2 MiB of UTF-8 text.');
  const count = csvRows(csv);
  if (count > 500) throw new BadRequestException('A campaign can contain up to 500 candidate rows.');
  const rowCount = integer(snapshot.rowCount, 'row count', count);
  if (rowCount !== count) throw new BadRequestException('The row count does not match the CSV.');
  const source = short(snapshot.source ?? snapshot.filename, 512, 'batch source');
  const meta = object(body.metadata) ? body.metadata : {};
  const inside = object(snapshot.metadata) ? snapshot.metadata : {};
  const field = (key: keyof CampaignMeta) =>
    meta[key] ?? body[key] ?? inside[key] ?? snapshot[key] ?? previous?.[key];
  const metadata: CampaignMeta = {
    name: short(field('name'), 160, 'campaign name', true),
    owner: short(field('owner'), 160, 'owner'),
    study: short(field('study'), 240, 'study'),
    objective: short(field('objective'), 4000, 'objective'),
  };
  const stage = short(snapshot.stage ?? body.stage, 80, 'stage') || 'Draft';
  const currency = short(snapshot.currency ?? 'USD', 3, 'currency');
  if (!/^[A-Z]{3}$/.test(currency)) throw new BadRequestException('Use a three-letter currency code.');
  const unitCost = numeric(snapshot.unitCost ?? snapshot.price, 'unit cost', 0, 1e12);
  if (snapshot.limits !== undefined && !object(snapshot.limits))
    throw new BadRequestException('Invalid criteria.');
  const limits = object(snapshot.limits) ? snapshot.limits : {};
  numeric(limits.mw, 'molecular weight threshold', 0, 1e9);
  numeric(limits.logp, 'logP threshold', -1e6, 1e6);
  numeric(limits.tpsa, 'TPSA threshold', 0, 1e9);
  const decisions = snapshot.decisions ?? {};
  if (!object(decisions) || Object.keys(decisions).length > 500)
    throw new BadRequestException('Invalid row decisions.');
  let queued = 0;
  for (const [id, d] of Object.entries(decisions)) {
    short(id, 160, 'row ID', true);
    if (!object(d) || typeof d.action !== 'string' || !actions.has(d.action))
      throw new BadRequestException('Invalid review action.');
    short(d.note, 2000, 'review note');
    short(d.time, 80, 'decision time');
    if (d.action === 'queue' || d.action === 'protected') queued++;
  }
  const audit = snapshot.audit ?? [];
  if (
    !Array.isArray(audit) ||
    audit.length > 2000 ||
    audit.some((e) => !object(e) || Buffer.byteLength(JSON.stringify(e)) > 8192)
  )
    throw new BadRequestException('Invalid campaign audit history.');
  for (const key of ['measurements', 'designs']) {
    const group = snapshot[key];
    if (group == null) continue;
    const entries = Array.isArray(group)
      ? group
      : key === 'measurements' && object(group)
        ? Object.values(group)
        : null;
    if (
      !entries ||
      entries.length > 2000 ||
      entries.some((entry) => !object(entry) || Buffer.byteLength(JSON.stringify(entry)) > 16384)
    )
      throw new BadRequestException('Invalid campaign ' + key + '.');
  }
  const json = JSON.stringify(snapshot);
  if (Buffer.byteLength(json) > 6 * 1024 * 1024 || json.includes('\\u0000'))
    throw new BadRequestException('Campaign data exceeds the storage limits.');
  const summary: CampaignSummary = {
    ...metadata,
    stage,
    source,
    rowCount,
    decisionCount: Object.keys(decisions).length,
    queuedCount: integer(snapshot.queuedCount, 'queued count', queued),
    protectedCount: integer(snapshot.protectedCount, 'protected count', 0),
    currency,
    unitCost,
  };
  const note = short(body.note, 2000, 'revision note');
  return { snapshot, json, metadata, summary, note };
}
export function requestHash(v: unknown): string {
  // Reorders object keys only, so equivalent JSON encodings replay the same request.
  const stable = JSON.stringify(v, (_k, x) =>
    object(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((key) => [key, x[key]]),
        )
      : x,
  );
  return createHash('sha256').update(stable).digest('hex');
}
