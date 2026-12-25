import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
pool.on('error', (e) => console.error('Database connection lost:', e.message));

export async function q<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await pool.query(sql, params)).rows as T[];
}
export async function one<T = any>(sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await q<T>(sql, params))[0];
}
export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}

// Each entry runs once, in order. Add new entries; never change old ones.
const migrations = [
  `
  create table workspaces (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    created_at timestamptz not null default now()
  );
  create table users (
    id uuid primary key default gen_random_uuid(),
    workspace_id uuid not null references workspaces on delete cascade,
    email text not null unique,
    name text not null,
    password_hash text not null,
    role text not null check (role in ('admin','member')),
    active boolean not null default true,
    created_at timestamptz not null default now()
  );
  create table sessions (
    id_hash text primary key,
    user_id uuid not null references users on delete cascade,
    csrf text not null,
    expires_at timestamptz not null
  );
  create table systems (
    id uuid primary key default gen_random_uuid(),
    workspace_id uuid not null references workspaces on delete cascade,
    slug text not null unique,
    name text not null,
    description text not null default '',
    base_url text not null,
    auth_type text not null default 'none' check (auth_type in ('none','api_key','bearer','basic')),
    auth_config jsonb not null default '{}',
    secret_enc text,
    headers jsonb not null default '{}',
    enabled boolean not null default true,
    created_at timestamptz not null default now()
  );
  create table user_systems (
    user_id uuid not null references users on delete cascade,
    system_id uuid not null references systems on delete cascade,
    primary key (user_id, system_id)
  );
  create table tools (
    id uuid primary key default gen_random_uuid(),
    system_id uuid not null references systems on delete cascade,
    name text not null,
    description text not null default '',
    method text not null,
    path text not null,
    access text not null check (access in ('read','write')),
    params jsonb not null default '[]',
    body_type text not null default 'json' check (body_type in ('json','form')),
    enabled boolean not null default false,
    created_at timestamptz not null default now(),
    unique (system_id, name)
  );
  create table oauth_clients (
    id text primary key,
    secret_hash text,
    name text not null,
    redirect_uris jsonb not null,
    auth_method text not null,
    created_at timestamptz not null default now()
  );
  create table oauth_codes (
    code_hash text primary key,
    client_id text not null references oauth_clients on delete cascade,
    user_id uuid not null references users on delete cascade,
    system_id uuid not null references systems on delete cascade,
    redirect_uri text not null,
    challenge text not null,
    can_write boolean not null,
    expires_at timestamptz not null
  );
  -- One connection = one client that one user connected to one system.
  create table connections (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references users on delete cascade,
    system_id uuid not null references systems on delete cascade,
    client_id text references oauth_clients on delete cascade,
    name text not null,
    can_write boolean not null,
    created_at timestamptz not null default now(),
    last_used_at timestamptz
  );
  create table tokens (
    hash text primary key,
    connection_id uuid not null references connections on delete cascade,
    kind text not null check (kind in ('access','refresh')),
    expires_at timestamptz not null,
    used_at timestamptz
  );
  create index on tokens (connection_id);
  create table audit_logs (
    id bigserial primary key,
    workspace_id uuid not null references workspaces on delete cascade,
    system_id uuid references systems on delete set null,
    user_id uuid references users on delete set null,
    system_name text not null,
    tool_name text not null,
    source text not null,
    access text not null,
    request text not null,
    args jsonb not null,
    status int,
    ok boolean not null,
    error text,
    duration_ms int not null,
    created_at timestamptz not null default now()
  );
  create index on audit_logs (workspace_id, id desc);
  create index on audit_logs (system_id, created_at);
  `,
  `
  create table tv_screens (
    id uuid primary key default gen_random_uuid(),
    workspace_id uuid not null references workspaces on delete cascade,
    name text not null,
    hash text not null unique,
    created_at timestamptz not null default now(),
    last_seen_at timestamptz
  );
  create index on audit_logs (workspace_id, created_at);
  `,
];

export async function migrate() {
  await tx(async (c) => {
    await c.query('select pg_advisory_xact_lock(727401)');
    await c.query('create table if not exists schema_migrations (version int primary key)');
    const done = (await c.query('select coalesce(max(version),0) v from schema_migrations')).rows[0].v as number;
    for (let i = done; i < migrations.length; i++) {
      await c.query(migrations[i]!);
      await c.query('insert into schema_migrations values ($1)', [i + 1]);
    }
  });
}

export async function cleanup() {
  await q('delete from sessions where expires_at < now()');
  await q('delete from oauth_codes where expires_at < now()');
  await q('delete from tokens where expires_at < now()');
  await q('delete from connections c where not exists (select 1 from tokens t where t.connection_id = c.id)');
  await q(`delete from oauth_clients c where created_at < now() - interval '1 day'
           and not exists (select 1 from connections x where x.client_id = c.id)
           and not exists (select 1 from oauth_codes x where x.client_id = c.id)`);
  await q('delete from audit_logs where created_at < now() - make_interval(days => $1)', [config.logRetentionDays]);
}
