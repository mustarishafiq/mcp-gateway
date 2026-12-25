import { randomUUID } from 'node:crypto';
import express, { Router } from 'express';
import { encrypt, hashPassword, randomToken, safeEqual, sha256, verifyPassword } from './crypto.js';
import { one, q, tx } from './db.js';
import { UserError } from './errors.js';
import { callTool, type SystemRow, type ToolRow } from './execute.js';
import { importText } from './importers.js';
import { approveCode, listScreens, publish, requestCode, snapshot, stream } from './live.js';
import { accessibleSystems, mcpUrl } from './oauth.js';
import { checkUrl, outbound } from './outbound.js';
import { RateLimit } from './ratelimit.js';
import { currentUser, endSession, requireAdmin, requireUser, startSession, type User } from './session.js';
import { parseTool, RESERVED_HEADERS, snake, type ToolDef } from './tools.js';

const setupCode = randomToken().slice(0, 12);
const hasUsers = async () => !!(await one('select 1 from users limit 1'));
export async function announceSetup() {
  if (!(await hasUsers())) console.log(`\nNo admin yet. Open the dashboard and use this setup code: ${setupCode}\n`);
}
export const setupCodeForTests = () => setupCode;

const text = (v: unknown, label: string, max = 200) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw new UserError(`${label} is required.`);
  if (s.length > max) throw new UserError(`${label} is too long (maximum ${max} characters).`);
  return s;
};
const email = (v: unknown) => {
  const e = text(v, 'Email').toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(e)) throw new UserError('Email is not valid.');
  return e;
};
const password = (v: unknown) => {
  if (typeof v !== 'string' || v.length < 10 || v.length > 200) throw new UserError('Password must be at least 10 characters.');
  return v;
};

export const api = Router();
api.use((_req, res, next) => { res.set('cache-control', 'no-store'); next(); });
api.use(express.json({ limit: '12mb' }));

const loginIp = new RateLimit(30, 15 * 60_000);
const loginAccount = new RateLimit(8, 15 * 60_000);
let dummyHash: Promise<string> | undefined;

api.get('/me', async (req, res) => {
  const user = await currentUser(req);
  res.json(user ? { user } : { setup: !(await hasUsers()) });
});
api.post('/setup', async (req, res) => {
  if (!loginIp.take(req.ip ?? '')) throw new UserError('Too many attempts. Try again in 15 minutes.', 429);
  if (!safeEqual(String(req.body?.code ?? '').trim(), setupCode)) throw new UserError('Wrong setup code. Check the server log.');
  const [n, e, w, h] = [text(req.body.name, 'Name', 80), email(req.body.email), text(req.body.workspace, 'Company name', 80), await hashPassword(password(req.body.password))];
  const id = await tx(async (c) => {
    await c.query('select pg_advisory_xact_lock(727402)');
    if ((await c.query('select 1 from users limit 1')).rowCount) throw new UserError('An admin already exists. Please log in.');
    const ws = (await c.query('insert into workspaces (name) values ($1) returning id', [w])).rows[0].id;
    return (await c.query(`insert into users (workspace_id, email, name, password_hash, role) values ($1,$2,$3,$4,'admin') returning id`, [ws, e, n, h])).rows[0].id;
  });
  await startSession(res, id);
  res.json({ ok: true });
});
api.post('/login', async (req, res) => {
  const e = String(req.body?.email ?? '').trim().toLowerCase();
  if (!loginIp.take(req.ip ?? '') || !loginAccount.take(e)) throw new UserError('Too many attempts. Try again in 15 minutes.', 429);
  const u = await one('select id, password_hash, active from users where email=$1', [e]);
  // Take the same time to answer even when the email does not exist.
  const ok = await verifyPassword(String(req.body?.password ?? '').slice(0, 200), u?.password_hash ?? (await (dummyHash ??= hashPassword(randomToken()))));
  if (!u || !ok || !u.active) throw new UserError('Wrong email or password.', 401);
  loginAccount.clear(e);
  await startSession(res, u.id);
  res.json({ ok: true });
});

// The live display works with an admin session or a paired TV, so it checks access itself.
api.get('/tv', snapshot);
api.get('/tv/stream', stream);
api.post('/tv/code', requestCode);

api.use(requireUser);
const me = (res: express.Response) => res.locals.user as User;
api.use((req, res, next) => {
  if (req.method !== 'GET' && !req.path.endsWith('/run')) res.on('finish', () => { if (res.statusCode < 400) publish(me(res).workspace_id, 'changed'); });
  next();
});

api.post('/logout', async (req, res) => { await endSession(req, res); res.json({ ok: true }); });
api.post('/password', async (req, res) => {
  const u = me(res);
  if (!loginAccount.take(u.email)) throw new UserError('Too many attempts. Try again in 15 minutes.', 429);
  const row = await one('select password_hash from users where id=$1', [u.id]);
  if (!(await verifyPassword(String(req.body?.current ?? '').slice(0, 200), row!.password_hash))) throw new UserError('Current password is wrong.');
  await q('update users set password_hash=$1 where id=$2', [await hashPassword(password(req.body.password)), u.id]);
  await q('delete from sessions where user_id=$1', [u.id]);
  await startSession(res, u.id);
  res.json({ ok: true });
});

// ---------- Systems ----------

const publicSystem = ({ secret_enc, workspace_id, ...s }: SystemRow, admin: boolean) =>
  admin ? { ...s, has_secret: !!secret_enc, mcp_url: mcpUrl(s.slug) }
    : { id: s.id, slug: s.slug, name: s.name, description: s.description, enabled: s.enabled, hue: s.hue, mcp_url: mcpUrl(s.slug), base_url: new URL(s.base_url).origin };

async function getSystem(res: express.Response, id: unknown) {
  const s = (await accessibleSystems(me(res))).find((x) => x.id === id);
  if (!s) throw new UserError('System not found.', 404);
  return s;
}

function parseSystem(b: any, old?: SystemRow) {
  const url = checkUrl(text(b.base_url, 'Base URL', 500));
  if (url.search || url.hash) throw new UserError('Base URL cannot contain "?" or "#".');
  const base_url = url.href.replace(/\/+$/, '');
  const auth_type = b.auth_type ?? 'none';
  if (!['none', 'api_key', 'bearer', 'basic'].includes(auth_type)) throw new UserError('Authentication type is not valid.');
  let auth_config: Record<string, string> = {};
  if (auth_type === 'basic') auth_config = { username: String(b.auth_config?.username ?? '').slice(0, 200) };
  if (auth_type === 'api_key') {
    const name = text(b.auth_config?.name, 'Header or query name for the API key', 100);
    const where = b.auth_config?.in === 'query' ? 'query' : 'header';
    if (where === 'header' && !/^[A-Za-z0-9-_]+$/.test(name)) throw new UserError('Header name is not valid.');
    auth_config = { in: where, name, ...(b.auth_config?.prefix?.trim() ? { prefix: String(b.auth_config.prefix).trim().slice(0, 40) } : {}) };
  }
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(b.headers ?? {})) {
    if (!/^[A-Za-z0-9-_]+$/.test(k) || (RESERVED_HEADERS.has(k.toLowerCase()) && !['accept', 'user-agent'].includes(k.toLowerCase())) || !/^[\x20-\x7e]{0,1000}$/.test(String(v)))
      throw new UserError(`Header "${k}" is not valid.`);
    headers[k.toLowerCase()] = String(v);
  }
  const secret = typeof b.secret === 'string' ? b.secret.trim() : '';
  if (secret.length > 8000 || /[^\x20-\x7e]/.test(secret) && auth_type !== 'basic') throw new UserError('Credential contains invalid characters.');
  if (old?.secret_enc && !secret && auth_type !== 'none') {
    if (new URL(old.base_url).origin !== url.origin) throw new UserError('The API host changed. Enter the credential again for the new host.');
    if (old.auth_type !== auth_type) throw new UserError('The authentication type changed. Enter a new credential.');
  }
  return { name: text(b.name, 'System name', 80), description: String(b.description ?? '').trim().slice(0, 2000), base_url, auth_type, auth_config, headers, secret };
}

async function insertTools(c: { query: (s: string, p: unknown[]) => Promise<any> }, systemId: string, defs: ToolDef[]) {
  for (const t of defs)
    await c.query(`insert into tools (system_id, name, description, method, path, access, params, body_type, enabled) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      on conflict (system_id, name) do update set description=excluded.description, method=excluded.method, path=excluded.path, params=excluded.params, body_type=excluded.body_type,
        access=excluded.access, enabled = tools.enabled and tools.access = excluded.access and tools.method = excluded.method and tools.path = excluded.path`,
      [systemId, t.name, t.description, t.method, t.path, t.access, JSON.stringify(t.params), t.body_type, t.access === 'read']);
}
const parseTools = (v: unknown): ToolDef[] => {
  if (!Array.isArray(v)) return [];
  if (v.length > 500) throw new UserError('You can import up to 500 endpoints at a time.');
  const defs = v.map(parseTool);
  if (new Set(defs.map((d) => d.name)).size !== defs.length) throw new UserError('Some tool names are repeated.');
  return defs;
};

api.get('/systems', async (_req, res) => {
  const u = me(res);
  const systems = await accessibleSystems(u);
  const ids = systems.map((s) => s.id);
  const tools = await q(`select system_id, access, enabled, count(*)::int n from tools where system_id = any($1) group by 1,2,3`, [ids]);
  const calls = await q<{ system_id: string; ago: number; n: number; failed: number }>(`select system_id, floor(extract(epoch from now() - created_at) / 3600)::int ago, count(*)::int n, count(*) filter (where not ok)::int failed
    from audit_logs where system_id = any($1) and created_at > now() - interval '1 day' group by 1, 2`, [ids]);
  res.json(systems.map((s) => {
    const n = (access: string, enabled?: boolean) => tools.filter((t) => t.system_id === s.id && t.access === access && (enabled === undefined || t.enabled === enabled)).reduce((a, t) => a + t.n, 0);
    const mine = calls.filter((x) => x.system_id === s.id);
    const hours = Array.from({ length: 24 }, (_, i) => mine.find((x) => x.ago === 23 - i)?.n ?? 0);
    return { ...publicSystem(s, u.role === 'admin'), read_on: n('read', true), write_on: n('write', true), total: n('read') + n('write'), calls: mine.reduce((a, x) => a + x.n, 0), failed: mine.reduce((a, x) => a + x.failed, 0), hours };
  }));
});
api.get('/systems/:id', async (req, res) => {
  const s = await getSystem(res, req.params.id), admin = me(res).role === 'admin';
  const tools = await q<ToolRow>('select * from tools where system_id=$1 and ($2 or enabled) order by path, method', [s.id, admin]);
  res.json({ ...publicSystem(s, admin), tools: admin ? tools : tools.map(({ id, name, description, access, enabled }) => ({ id, name, description, access, enabled })) });
});

api.post('/import/preview', requireAdmin, async (req, res) => {
  const url = String(req.body?.url ?? '').trim();
  let content = String(req.body?.content ?? '');
  if (url) {
    const r = await outbound(checkUrl(url), {}, 10 * 1024 * 1024);
    if (r.status !== 200) throw new UserError(`Could not fetch the file: HTTP ${r.status}.`);
    if (r.truncated) throw new UserError('File is larger than 10 MB.');
    content = r.body.toString('utf8');
  }
  if (!content.trim()) throw new UserError('Enter a URL, a file or a cURL command.');
  const result = importText(content, url || undefined);
  if (!result.tools.length) throw new UserError(['No endpoints could be imported.', ...result.warnings].join(' '));
  res.json(result);
});

api.post('/systems', requireAdmin, async (req, res) => {
  const s = parseSystem(req.body ?? {}), defs = parseTools(req.body.tools), id = randomUUID();
  const base = snake(s.name).replace(/_/g, '-').slice(0, 40) || 'system';
  const slug = await tx(async (c) => {
    // Slugs are unique across the server, not per company, because they are part of the URL.
    await c.query('select pg_advisory_xact_lock(727403)');
    let slug = base;
    for (let i = 2; (await c.query('select 1 from systems where slug=$1', [slug])).rowCount; i++) slug = `${base}-${i}`;
    await c.query(`insert into systems (id, workspace_id, slug, name, description, base_url, auth_type, auth_config, headers, secret_enc) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [id, me(res).workspace_id, slug, s.name, s.description, s.base_url, s.auth_type, s.auth_config, s.headers, s.secret ? encrypt(s.secret, id) : null]);
    await insertTools(c, id, defs);
    return slug;
  });
  res.status(201).json({ id, slug });
});
api.put('/systems/:id', requireAdmin, async (req, res) => {
  const old = await getSystem(res, req.params.id), s = parseSystem(req.body ?? {}, old);
  const secret = s.auth_type === 'none' ? null : s.secret ? encrypt(s.secret, old.id) : old.secret_enc;
  await q('update systems set name=$2, description=$3, base_url=$4, auth_type=$5, auth_config=$6, headers=$7, secret_enc=$8 where id=$1',
    [old.id, s.name, s.description, s.base_url, s.auth_type, s.auth_config, s.headers, secret]);
  res.json({ ok: true });
});
api.post('/systems/:id/enabled', requireAdmin, async (req, res) => {
  const s = await getSystem(res, req.params.id);
  await q('update systems set enabled=$2 where id=$1', [s.id, !!req.body?.enabled]);
  res.json({ ok: true });
});
api.delete('/systems/:id', requireAdmin, async (req, res) => {
  await q('delete from systems where id=$1', [(await getSystem(res, req.params.id)).id]);
  res.json({ ok: true });
});

// ---------- Tools ----------

api.post('/systems/:id/import', requireAdmin, async (req, res) => {
  const s = await getSystem(res, req.params.id), defs = parseTools(req.body?.tools);
  if (!defs.length) throw new UserError('Select at least one endpoint.');
  await tx((c) => insertTools(c, s.id, defs));
  res.json({ ok: true });
});
const clash = (e: any): never => { throw e?.code === '23505' ? new UserError('This tool name is already used in this system.') : e; };
api.post('/systems/:id/tools', requireAdmin, async (req, res) => {
  const s = await getSystem(res, req.params.id), t = parseTool(req.body);
  const row = await one(`insert into tools (system_id, name, description, method, path, access, params, body_type, enabled) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [s.id, t.name, t.description, t.method, t.path, t.access, JSON.stringify(t.params), t.body_type, t.access === 'read']).catch(clash);
  res.status(201).json(row);
});
async function getTool(res: express.Response, systemId: unknown, id: unknown) {
  const system = await getSystem(res, systemId);
  const tool = (await q<ToolRow>('select * from tools where system_id=$1', [system.id])).find((t) => t.id === id);
  if (!tool) throw new UserError('Tool not found.', 404);
  return { system, tool };
}
api.put('/systems/:id/tools/:tool', requireAdmin, async (req, res) => {
  const { tool } = await getTool(res, req.params.id, req.params.tool), t = parseTool(req.body);
  await q('update tools set name=$2, description=$3, method=$4, path=$5, access=$6, params=$7, body_type=$8 where id=$1',
    [tool.id, t.name, t.description, t.method, t.path, t.access, JSON.stringify(t.params), t.body_type]).catch(clash);
  res.json({ ok: true });
});
api.delete('/systems/:id/tools/:tool', requireAdmin, async (req, res) => {
  await q('delete from tools where id=$1', [(await getTool(res, req.params.id, req.params.tool)).tool.id]);
  res.json({ ok: true });
});
api.post('/systems/:id/tools-enabled', requireAdmin, async (req, res) => {
  const s = await getSystem(res, req.params.id);
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
  await q('update tools set enabled=$3 where system_id=$1 and id::text = any($2)', [s.id, ids, !!req.body?.enabled]);
  res.json({ ok: true });
});
api.post('/systems/:id/tools/:tool/run', requireAdmin, async (req, res) => {
  const { system, tool } = await getTool(res, req.params.id, req.params.tool);
  const args = req.body?.args;
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new UserError('Input must be a JSON object.');
  res.json(await callTool(system, tool, args, { userId: me(res).id, source: 'Dashboard test' }));
});

// ---------- Connections & tokens ----------

api.get('/connections', async (_req, res) => {
  const u = me(res);
  res.json(await q(`select c.id, c.name, c.can_write, c.created_at, c.last_used_at, c.client_id is null as manual, s.id system_id, s.name system_name, u.name user_name, u.id = $1 as mine,
      (select max(expires_at) from tokens t where t.connection_id = c.id) expires_at
    from connections c join systems s on s.id = c.system_id join users u on u.id = c.user_id
    where u.workspace_id=$2 and ($3 = 'admin' or u.id=$1) order by c.created_at desc`, [u.id, u.workspace_id, u.role]));
});
api.post('/connections', async (req, res) => {
  const s = await getSystem(res, req.body?.system_id), days = [30, 90, 365].includes(req.body?.days) ? req.body.days : 90;
  const name = text(req.body?.name, 'Token name', 80), token = randomToken('mgw_');
  await tx(async (c) => {
    const conn = (await c.query('insert into connections (user_id, system_id, name, can_write) values ($1,$2,$3,$4) returning id', [me(res).id, s.id, name, !!req.body.can_write])).rows[0].id;
    await c.query(`insert into tokens (hash, connection_id, kind, expires_at) values ($1,$2,'access', now() + make_interval(days => $3))`, [sha256(token), conn, days]);
  });
  res.status(201).json({ token, mcp_url: mcpUrl(s.slug), slug: s.slug });
});
api.delete('/connections/:id', async (req, res) => {
  const u = me(res);
  const r = await q(`delete from connections c using users o where c.id::text=$1 and o.id = c.user_id and o.workspace_id=$2 and ($3='admin' or o.id=$4) returning c.id`,
    [req.params.id, u.workspace_id, u.role, u.id]);
  if (!r.length) throw new UserError('Connection not found.', 404);
  res.json({ ok: true });
});

// ---------- Log ----------

/** 24-hour summary for the charts; members only see their own calls. */
api.get('/stats', async (_req, res) => {
  const u = me(res), scope = `workspace_id=$1 and ($2='admin' or user_id=$3) and created_at > now() - interval '1 day'`, p = [u.workspace_id, u.role, u.id];
  const rows = await q<{ ago: number; ok: number; failed: number }>(`select floor(extract(epoch from now() - created_at) / 3600)::int ago, count(*) filter (where ok)::int ok, count(*) filter (where not ok)::int failed from audit_logs where ${scope} group by 1`, p);
  const sum = await one(`select count(*)::int total, count(*) filter (where ok)::int ok, coalesce(percentile_cont(0.5) within group (order by duration_ms), 0)::int median_ms from audit_logs where ${scope}`, p);
  const top = await q(`select tool_name, system_name, count(*)::int n from audit_logs where ${scope} group by 1, 2 order by n desc, 1 limit 5`, p);
  res.json({ ...sum, top, hours: Array.from({ length: 24 }, (_, i) => { const r = rows.find((x) => x.ago === 23 - i); return { ok: r?.ok ?? 0, failed: r?.failed ?? 0 }; }) });
});

api.get('/logs', async (req, res) => {
  const u = me(res), before = /^\d{1,18}$/.test(String(req.query.before)) ? String(req.query.before) : null;
  res.json(await q(`select l.id, l.system_name, l.tool_name, l.source, l.access, l.request, l.args, l.status, l.ok, l.error, l.duration_ms, l.created_at, x.name user_name
    from audit_logs l left join users x on x.id = l.user_id
    where l.workspace_id=$1 and ($2='admin' or l.user_id=$3) and ($4::bigint is null or l.id < $4) and ($5::text is null or l.system_id::text=$5) and (not $6 or not l.ok)
    order by l.id desc limit 50`, [u.workspace_id, u.role, u.id, before, req.query.system ? String(req.query.system) : null, req.query.failed === '1']));
});

// ---------- TV screens ----------

api.get('/screens', requireAdmin, async (_req, res) => { res.json(await listScreens(me(res).workspace_id)); });
api.post('/screens', requireAdmin, async (req, res) => {
  await approveCode(me(res).workspace_id, text(req.body?.code, 'Code', 20), text(req.body?.name, 'Screen name', 60));
  res.status(201).json({ ok: true });
});
api.delete('/screens/:id', requireAdmin, async (req, res) => {
  const r = await q('delete from tv_screens where id::text=$1 and workspace_id=$2 returning id', [req.params.id, me(res).workspace_id]);
  if (!r.length) throw new UserError('Screen not found.', 404);
  res.json({ ok: true });
});

// ---------- Users ----------

api.get('/users', requireAdmin, async (_req, res) => {
  res.json(await q(`select id, email, name, role, active, coalesce((select json_agg(system_id) from user_systems a where a.user_id = u.id), '[]') system_ids
    from users u where workspace_id=$1 order by name`, [me(res).workspace_id]));
});
async function saveUser(res: express.Response, b: any, id?: string) {
  const u = me(res), name = text(b?.name, 'Name', 80), role = b.role === 'admin' ? 'admin' : 'member', active = b.active !== false;
  if (id === u.id && (role !== 'admin' || !active)) throw new UserError('You cannot remove your own admin access.');
  const allowed = new Set((await accessibleSystems(u)).map((s) => s.id));
  const systems = (Array.isArray(b.system_ids) ? b.system_ids : []).filter((x: any) => allowed.has(x));
  const hash = !id || b.password ? await hashPassword(password(b.password)) : null;
  await tx(async (c) => {
    if (id) {
      const r = await c.query('update users set name=$3, role=$4, active=$5, password_hash=coalesce($6,password_hash) where id::text=$1 and workspace_id=$2', [id, u.workspace_id, name, role, active, hash]);
      if (!r.rowCount) throw new UserError('User not found.', 404);
      if (!active || (hash && id !== u.id)) await c.query('delete from sessions where user_id=$1', [id]);
      if (!active) await c.query('delete from connections where user_id=$1', [id]);
    } else {
      id = (await c.query('insert into users (workspace_id, email, name, password_hash, role, active) values ($1,$2,$3,$4,$5,$6) returning id', [u.workspace_id, email(b.email), name, hash, role, active])
        .catch((e) => { throw e.code === '23505' ? new UserError('This email is already registered.') : e; })).rows[0].id;
    }
    await c.query('delete from user_systems where user_id=$1', [id]);
    await c.query('insert into user_systems select $1, unnest($2::uuid[])', [id, systems]);
  });
}
api.post('/users', requireAdmin, async (req, res) => { await saveUser(res, req.body); res.status(201).json({ ok: true }); });
api.put('/users/:id', requireAdmin, async (req, res) => { await saveUser(res, req.body, String(req.params.id)); res.json({ ok: true }); });
api.use((_req, _res) => { throw new UserError('Route not found.', 404); });
