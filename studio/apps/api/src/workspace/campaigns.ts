import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { AuthService } from './auth';
import { Storage } from './storage';
import type { Row, Session } from './storage';
import { campaignInput, object, requestHash, short } from './campaign-data';
import type { CampaignSummary, Fields } from './campaign-data';

const decoded = (v: any): any => (typeof v === 'string' ? JSON.parse(v) : v);
function label(
  row: Row,
  projection: CampaignSummary,
  version = Number(row.version),
  updatedAt = row.updated_at,
) {
  const { name, owner, study, objective } = projection;
  return {
    id: row.id,
    version,
    createdAt: row.created_at,
    updatedAt,
    ...projection,
    metadata: { name, owner, study, objective },
  };
}
function info(r: Row) {
  const s = decoded(r.summary);
  return {
    id: r.id,
    version: Number(r.version),
    createdAt: r.created_at,
    createdBy: r.actor_email,
    note: r.note,
    restoredFromVersion: r.restored_from === null ? null : Number(r.restored_from),
    name: s.name,
    metadata: { name: s.name, owner: s.owner, study: s.study, objective: s.objective },
    stage: s.stage,
  };
}
function full(r: Row) {
  return { ...info(r), snapshot: decoded(r.snapshot) };
}
async function owned(s: Session, id: string, userId: string) {
  const [row] = await s.all('SELECT * FROM campaign WHERE id=? AND owner_id=?' + s.lock, [id, userId]);
  if (!row) throw new NotFoundException('Campaign not found.');
  return row;
}
const metaColumns = 'id,version,created_at,actor_email,note,restored_from,summary';
function positive(v: unknown, label: string) {
  if (!Number.isSafeInteger(v) || Number(v) < 1) throw new BadRequestException('Invalid ' + label + '.');
  return Number(v);
}
function key(body: Fields) {
  return body.requestId === undefined ? randomUUID() : short(body.requestId, 128, 'request ID', true);
}
function conflict(currentVersion: number, message: string) {
  return new ConflictException({ statusCode: 409, message, currentVersion });
}
type User = { id: string; email: string };

@Controller('campaigns')
export class CampaignsController {
  constructor(
    private readonly auth: AuthService,
    private readonly db: Storage,
  ) {}
  @Get() async list(@Req() req: IncomingMessage) {
    const user = await this.auth.require(req);
    const rows = await this.db.transaction((s) =>
      s.all(
        'SELECT id,version,created_at,updated_at,summary FROM campaign WHERE owner_id=? ORDER BY updated_at DESC,id',
        [user.id],
      ),
    );
    return { campaigns: rows.map((row) => label(row, decoded(row.summary))) };
  }
  @Get(':id') async open(@Req() req: IncomingMessage, @Param('id') id: string) {
    const user = await this.auth.require(req);
    return this.db.transaction(async (s) => {
      const c = await owned(s, id, user.id);
      const history = await s.all(
        'SELECT ' + metaColumns + ' FROM campaign_revision WHERE campaign_id=? ORDER BY version DESC',
        [id],
      );
      const [latest] = await s.all('SELECT * FROM campaign_revision WHERE campaign_id=? AND version=?', [
        id,
        c.version,
      ]);
      return {
        campaign: label(c, decoded(c.summary)),
        revision: full(latest),
        revisions: history.map(info),
      };
    });
  }
  @Get(':id/revisions/:version') async inspect(
    @Req() req: IncomingMessage,
    @Param('id') id: string,
    @Param('version') version: string,
  ) {
    const user = await this.auth.require(req);
    return this.db.transaction(async (s) => {
      const c = await owned(s, id, user.id);
      const [r] = await s.all('SELECT * FROM campaign_revision WHERE campaign_id=? AND version=?', [
        id,
        positive(Number(version), 'revision'),
      ]);
      if (!r) throw new NotFoundException('Campaign revision not found.');
      return { campaign: label(c, decoded(c.summary)), revision: full(r) };
    });
  }
  @Post() async create(@Req() req: IncomingMessage, @Body() body: Fields) {
    const user = await this.auth.require(req);
    const value = campaignInput(body);
    const requestKey = key(body),
      id = randomUUID(),
      time = new Date().toISOString();
    const hash = requestHash(body);
    return this.db.transaction(async (s) => {
      await s.all(
        'INSERT INTO campaign(id,owner_id,create_key,version,created_at,updated_at,summary) VALUES(?,?,?,0,?,?,?) ON CONFLICT(owner_id,create_key) DO NOTHING',
        [id, user.id, requestKey, time, time, JSON.stringify(value.summary)],
      );
      const [c] = await s.all('SELECT * FROM campaign WHERE owner_id=? AND create_key=?' + s.lock, [
        user.id,
        requestKey,
      ]);
      return this.append(s, c, user, value, 0, requestKey, hash, null);
    });
  }
  @Post(':id/revisions') async save(
    @Req() req: IncomingMessage,
    @Param('id') id: string,
    @Body() body: Fields,
  ) {
    const user = await this.auth.require(req);
    if (!object(body)) throw new BadRequestException('A campaign revision is required.');
    const expected = positive(body.expectedVersion, 'expected version');
    const restored =
      body.restoredFromVersion == null ? null : positive(body.restoredFromVersion, 'restored version');
    const requestKey = key(body),
      hash = requestHash(body);
    return this.db.transaction(async (s) => {
      const c = await owned(s, id, user.id);
      const value = campaignInput(body, decoded(c.summary));
      return this.append(s, c, user, value, expected, requestKey, hash, restored);
    });
  }
  @Patch(':id/revisions') async patch(
    @Req() req: IncomingMessage,
    @Param('id') id: string,
    @Body() body: Fields,
  ) {
    return this.save(req, id, body);
  }
  private async append(
    s: Session,
    c: Row,
    user: User,
    value: ReturnType<typeof campaignInput>,
    expected: number,
    requestKey: string,
    hash: string,
    restored: number | null,
  ) {
    const [retry] = await s.all(
      'SELECT * FROM campaign_revision WHERE campaign_id=? AND request_key=?',
      [c.id, requestKey],
    );
    if (retry) {
      if (retry.request_hash !== hash)
        throw conflict(Number(c.version), 'This request ID was already used for another change.');
      return {
        campaign: label(c, decoded(retry.summary), retry.version, retry.created_at),
        revision: full(retry),
        currentVersion: Number(c.version),
      };
    }
    if (Number(c.version) !== expected)
      throw conflict(
        Number(c.version),
        'This campaign has a newer saved version. Reopen its latest version before saving.',
      );
    if (restored !== null && restored > Number(c.version))
      throw new BadRequestException('The historical version does not exist.');
    const version = expected + 1,
      id = randomUUID(),
      now = new Date().toISOString(),
      summary = JSON.stringify(value.summary);
    await s.all(
      'INSERT INTO campaign_revision(id,campaign_id,version,request_key,request_hash,created_at,actor_email,note,restored_from,summary,snapshot) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [id, c.id, version, requestKey, hash, now, user.email, value.note, restored, summary, value.json],
    );
    await s.all('UPDATE campaign SET version=?,updated_at=?,summary=? WHERE id=?', [
      version,
      now,
      summary,
      c.id,
    ]);
    const r = {
      id,
      version,
      created_at: now,
      actor_email: user.email,
      note: value.note,
      restored_from: restored,
      summary: value.summary,
      snapshot: value.snapshot,
    };
    return {
      campaign: label(c, value.summary, version, now),
      revision: full(r),
      currentVersion: version,
    };
  }
}
