import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { AuthService } from './auth';
import { Storage } from './storage';
import type { Row, Session } from './storage';

type Write = { name?: unknown; drugId?: unknown; snapshot?: unknown; requestId?: unknown };

function text(value: unknown, max: number, field: string) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    throw new BadRequestException('Invalid ' + field + '.');
  return value.trim();
}
function snapshot(body: Write) {
  const value = body?.snapshot;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new BadRequestException('A project requires a snapshot object.');
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json, 'utf8') > 400_000)
    throw new BadRequestException('The saved experiment exceeds 400 KB.');
  return json;
}
function requestKey(body: Write) {
  return body?.requestId === undefined ? randomUUID() : text(body.requestId, 128, 'requestId');
}
function revision(row: Row) {
  return {
    id: row.id,
    createdAt: row.created_at,
    snapshot: typeof row.snapshot === 'string' ? JSON.parse(row.snapshot) : row.snapshot,
  };
}
function summary(project: Row, count: number) {
  return {
    id: project.id,
    name: project.name,
    drugId: project.drug_id,
    updatedAt: project.updated_at,
    revisionCount: count,
  };
}
async function owned(session: Session, owner: string, id: string) {
  const [row] = await session.all(
    'SELECT id,name,drug_id,updated_at FROM project WHERE id=? AND owner_id=?' + session.lock,
    [id, owner],
  );
  if (!row) throw new NotFoundException('Project not found.');
  return row;
}
async function append(session: Session, project: Row, json: string, key: string) {
  const [count] = await session.all('SELECT COUNT(*) AS n FROM revision WHERE project_id=?', [
    project.id,
  ]);
  const existing = await session.all('SELECT * FROM revision WHERE project_id=? AND request_key=?', [
    project.id,
    key,
  ]);
  if (existing.length)
    return { project: summary(project, Number(count.n)), revision: revision(existing[0]) };
  const id = randomUUID(),
    now = new Date().toISOString(),
    next = Number(count.n) + 1;
  await session.all(
    'INSERT INTO revision(id,project_id,ordinal,request_key,created_at,snapshot) VALUES(?,?,?,?,?,?)',
    [id, project.id, next, key, now, json],
  );
  await session.all('UPDATE project SET updated_at=? WHERE id=?', [now, project.id]);
  return {
    project: summary({ ...project, updated_at: now }, next),
    revision: { id, createdAt: now, snapshot: JSON.parse(json) },
  };
}

@Controller('projects')
export class ProjectsController {
  constructor(
    private readonly auth: AuthService,
    private readonly db: Storage,
  ) {}

  @Get() async list(@Req() request: IncomingMessage) {
    const { id } = await this.auth.require(request);
    const rows = await this.db.transaction((s) =>
      s.all(
        'SELECT p.id,p.name,p.drug_id,p.updated_at,COUNT(r.id) AS n FROM project p LEFT JOIN revision r ON r.project_id=p.id WHERE p.owner_id=? GROUP BY p.id,p.name,p.drug_id,p.updated_at ORDER BY p.updated_at DESC,p.id',
        [id],
      ),
    );
    return { projects: rows.map((row) => summary(row, Number(row.n))) };
  }
  @Get(':id') async open(@Req() request: IncomingMessage, @Param('id') id: string) {
    const user = await this.auth.require(request);
    return this.db.transaction(async (s) => {
      const project = await owned(s, user.id, id);
      const rows = await s.all(
        'SELECT id,created_at,snapshot FROM revision WHERE project_id=? ORDER BY ordinal',
        [id],
      );
      return { project: summary(project, rows.length), revisions: rows.map(revision) };
    });
  }
  @Post() async create(@Req() request: IncomingMessage, @Body() body: Write) {
    const user = await this.auth.require(request);
    const name = text(body?.name, 120, 'project name'),
      drugId = text(body?.drugId, 140, 'drugId');
    const key = requestKey(body),
      json = snapshot(body),
      newId = randomUUID();
    return this.db.transaction(async (s) => {
      await s.all(
        'INSERT INTO project(id,owner_id,name,drug_id,updated_at,create_key) VALUES(?,?,?,?,?,?) ON CONFLICT(owner_id,create_key) DO NOTHING',
        [newId, user.id, name, drugId, new Date().toISOString(), key],
      );
      const [p] = await s.all(
        'SELECT id,name,drug_id,updated_at FROM project WHERE owner_id=? AND create_key=?' + s.lock,
        [user.id, key],
      );
      if (p.name !== name || p.drug_id !== drugId)
        throw new ConflictException('This request ID already identifies another project.');
      return append(s, p, json, key);
    });
  }
  @Post(':id/revisions') async save(
    @Req() request: IncomingMessage,
    @Param('id') id: string,
    @Body() body: Write,
  ) {
    const user = await this.auth.require(request);
    const json = snapshot(body),
      key = requestKey(body);
    return this.db.transaction(async (s) => append(s, await owned(s, user.id, id), json, key));
  }
  @Delete(':id') async remove(@Req() request: IncomingMessage, @Param('id') id: string) {
    const user = await this.auth.require(request);
    await this.db.transaction(async (s) => {
      await owned(s, user.id, id);
      await s.all('DELETE FROM project WHERE id=? AND owner_id=?', [id, user.id]);
    });
    return { ok: true };
  }
}
