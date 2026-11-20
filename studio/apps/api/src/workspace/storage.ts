import { Injectable, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

type Params = (string | number | null)[];
export type Row = Record<string, any>;
type PgClient = {
  query(sql: string, args?: Params): Promise<{ rows: Row[] }>;
  release(): void;
};
type PgPool = {
  connect(): Promise<PgClient>;
  end(): Promise<void>;
};
export type Session = {
  all(sql: string, args?: Params): Promise<Row[]>;
  lock: string;
};

@Injectable()
export class Storage implements OnModuleInit, OnApplicationShutdown {
  private sqlite?: DatabaseSync;
  private postgres?: PgPool;
  private queue: Promise<unknown> = Promise.resolve();

  async onModuleInit() {
    if (process.env.DATABASE_URL) {
      const { Pool } = require('pg') as {
        Pool: new (options: object) => PgPool;
      };
      this.postgres = new Pool({
        connectionString: process.env.DATABASE_URL,
        max: 8,
        connectionTimeoutMillis: 5000,
      });
    } else {
      const path = process.env.SQLITE_PATH || './data/pharmacraft.sqlite';
      if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
      this.sqlite = new DatabaseSync(path);
      this.sqlite.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
    }
    const snapshotType = this.postgres ? 'JSONB' : 'TEXT';
    const ddl = [
      'CREATE TABLE IF NOT EXISTS app_user (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, secret TEXT NOT NULL)',
      'CREATE TABLE IF NOT EXISTS app_session (token_digest TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE, expires_at BIGINT NOT NULL)',
      'CREATE INDEX IF NOT EXISTS app_session_expiry ON app_session(expires_at)',
      'CREATE TABLE IF NOT EXISTS project (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE, name TEXT NOT NULL, drug_id TEXT NOT NULL, updated_at TEXT NOT NULL, create_key TEXT NOT NULL, UNIQUE(owner_id,create_key))',
      'CREATE INDEX IF NOT EXISTS project_owner_date ON project(owner_id, updated_at)',
      'CREATE TABLE IF NOT EXISTS revision (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE, ordinal INTEGER NOT NULL, request_key TEXT NOT NULL, created_at TEXT NOT NULL, snapshot ' +
        snapshotType +
        ' NOT NULL, UNIQUE(project_id,ordinal), UNIQUE(project_id,request_key))',
      'CREATE TABLE IF NOT EXISTS campaign (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE, create_key TEXT NOT NULL, version INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, summary ' +
        snapshotType +
        ' NOT NULL, UNIQUE(owner_id,create_key))',
      'CREATE INDEX IF NOT EXISTS campaign_owner_date ON campaign(owner_id,updated_at)',
      'CREATE TABLE IF NOT EXISTS campaign_revision (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaign(id) ON DELETE CASCADE, version INTEGER NOT NULL, request_key TEXT NOT NULL, request_hash TEXT NOT NULL, created_at TEXT NOT NULL, actor_email TEXT NOT NULL,note TEXT NOT NULL,restored_from INTEGER,summary ' +
        snapshotType +
        ' NOT NULL,snapshot ' +
        snapshotType +
        ' NOT NULL,UNIQUE(campaign_id,version),UNIQUE(campaign_id,request_key))',
    ];
    await this.transaction(async (s) => {
      for (const query of ddl) await s.all(query);
    });
  }

  async onApplicationShutdown() {
    await this.queue;
    this.sqlite?.close();
    await this.postgres?.end();
  }

  async transaction<T>(work: (session: Session) => Promise<T>): Promise<T> {
    if (this.postgres) {
      const client = await this.postgres.connect();
      const session: Session = {
        lock: ' FOR UPDATE',
        all: async (sql, args = []) => {
          let index = 0;
          const query = sql.replace(/\?/g, () => '$' + ++index);
          return (await client.query(query, args)).rows;
        },
      };
      try {
        await client.query('BEGIN');
        const result = await work(session);
        await client.query('COMMIT');
        return result;
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    }
    const db = this.sqlite!;
    // DatabaseSync uses one connection. Queue the full callback to prevent interleaved transactions.
    const run = this.queue.then(async () => {
      const session: Session = {
        lock: '',
        all: async (sql, args = []) => {
          const stmt = db.prepare(sql);
          if (/^\s*(select|with)\b/i.test(sql)) return stmt.all(...args) as Row[];
          stmt.run(...args);
          return [];
        },
      };
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = await work(session);
        db.exec('COMMIT');
        return result;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
