import { randomInt } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import { config } from './config.js';
import { randomToken, sha256 } from './crypto.js';
import { one, q } from './db.js';
import { UserError } from './errors.js';
import { accessibleSystems } from './oauth.js';
import { RateLimit } from './ratelimit.js';
import { cookie, currentUser } from './session.js';

/** In-process events for the live display; enough for a single gateway instance. */
const bus = new EventEmitter().setMaxListeners(0);
export type LiveEvent = 'start' | 'end' | 'changed';
export const publish = (workspaceId: string, event: LiveEvent, data: object = {}) => void bus.emit(workspaceId, event, data);

// ---------- Screens ----------

/** Who is watching: a logged-in admin, or a TV that an admin has paired. */
interface Viewer { workspace_id: string; screen: string | null }
const COOKIE = config.secureCookies ? '__Host-mcpgw-tv' : 'mcpgw-tv';
const CODE_MS = 10 * 60_000, MAX_PENDING = 500, MAX_STREAMS = 200;
const pending = new Map<string, { code: string; expires: number }>();
const pairLimit = new RateLimit(20, 10 * 60_000);

async function viewer(req: Request): Promise<Viewer | undefined> {
  const user = await currentUser(req);
  if (user?.role === 'admin') return { workspace_id: user.workspace_id, screen: null };
  const token = cookie(req, COOKIE);
  return token ? one<Viewer>('select id screen, workspace_id from tv_screens where hash=$1', [sha256(token)]) : undefined;
}

/** A TV asks for a short code; it stays locked until an admin enters that code in the dashboard. */
export async function requestCode(req: Request, res: Response) {
  const now = Date.now(), old = cookie(req, COOKIE), known = old && pending.get(sha256(old));
  for (const [k, p] of pending) if (p.expires < now) pending.delete(k);
  if (known && known.expires > now) return void res.json({ code: known.code, seconds: Math.round((known.expires - now) / 1000) });
  if (!pairLimit.take(req.ip ?? '') || pending.size >= MAX_PENDING) throw new UserError('Too many attempts. Try again in 10 minutes.', 429);
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', used = new Set([...pending.values()].map((p) => p.code));
  let code: string;
  do code = Array.from({ length: 6 }, () => letters[randomInt(letters.length)]).join(''); while (used.has(code));
  const token = randomToken();
  pending.set(sha256(token), { code, expires: now + CODE_MS });
  res.cookie(COOKIE, token, { httpOnly: true, secure: config.secureCookies, sameSite: 'lax', path: '/', maxAge: 365 * 86_400_000 });
  res.json({ code, seconds: CODE_MS / 1000 });
}
export async function approveCode(workspaceId: string, code: string, name: string) {
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const hit = [...pending].find(([, p]) => p.code === clean && p.expires > Date.now());
  if (!hit) throw new UserError('This code is wrong or has expired. Check the code on the TV.');
  if ((await one('select count(*)::int n from tv_screens where workspace_id=$1', [workspaceId]))!.n >= 20) throw new UserError('You can connect up to 20 screens. Remove one first.');
  await q('insert into tv_screens (workspace_id, name, hash) values ($1,$2,$3)', [workspaceId, name, hit[0]]);
  pending.delete(hit[0]);
}
export async function listScreens(workspaceId: string) {
  const online = new Set([...streams.values()].map((v) => v.screen));
  const rows = await q('select id, name, created_at, last_seen_at from tv_screens where workspace_id=$1 order by created_at', [workspaceId]);
  return rows.map((r) => ({ ...r, online: online.has(r.id) }));
}

// ---------- Data ----------

/** The last 24 clock hours, oldest first. */
const hours = (rows: any[]) => Array.from({ length: 24 }, (_, i) => rows.filter((x) => x.ago === 23 - i).reduce((a, x) => ({ ok: a.ok + x.ok, failed: a.failed + x.failed }), { ok: 0, failed: 0 }));

/** Everything the display needs. Leaves out inputs, API responses, error text and user accounts. */
export async function snapshot(req: Request, res: Response) {
  const v = await viewer(req);
  if (!v) throw new UserError('This screen is not connected yet.', 401);
  const w = [v.workspace_id], day = `workspace_id=$1 and created_at > now() - interval '1 day'`;
  const [workspace, systems, hourly, apps, sum, minutes, tools, replay] = await Promise.all([
    one('select name from workspaces where id=$1', w),
    accessibleSystems({ id: null as unknown as string, workspace_id: v.workspace_id, role: 'admin' }),
    q(`select system_id, (extract(epoch from date_trunc('hour', now()) - date_trunc('hour', created_at)) / 3600)::int ago, count(*) filter (where ok)::int ok, count(*) filter (where not ok)::int failed from audit_logs where ${day} group by 1, 2`, w),
    q(`select name, sum(n)::int calls from (
         select distinct c.name, 0 n from connections c join users u on u.id = c.user_id join systems s on s.id = c.system_id where u.workspace_id=$1 and u.active and s.enabled
         union all select source, count(*) from audit_logs where ${day} group by 1) x group by 1 order by 2 desc, 1 limit 50`, w),
    one(`select count(*)::int total, count(*) filter (where ok)::int ok, coalesce(percentile_cont(0.5) within group (order by duration_ms), 0)::int median_ms from audit_logs where ${day}`, w),
    q(`select (extract(epoch from date_trunc('minute', now()) - date_trunc('minute', created_at)) / 60)::int ago, count(*) filter (where ok)::int ok, count(*) filter (where not ok)::int failed
       from audit_logs where workspace_id=$1 and created_at >= date_trunc('minute', now()) - interval '59 minutes' group by 1`, w),
    q(`select system_id, tool_name tool, count(*)::int n from audit_logs where ${day} group by 1, 2 order by n desc, 2 limit 500`, w),
    // Newest first; replayed by the display while nothing else is happening.
    q(`select system_id, system_name, source app, tool_name tool, ok, duration_ms ms, extract(epoch from now() - created_at)::int ago from audit_logs where ${day} order by id desc limit 240`, w),
  ]);
  res.json({
    workspace: workspace?.name, ...sum, apps, replay, tools: tools.slice(0, 5), hours: hours(hourly),
    systems: systems.map((s) => {
      const mine = hourly.filter((x) => x.system_id === s.id);
      return { id: s.id, name: s.name, hue: s.hue, enabled: s.enabled, calls: mine.reduce((a, x) => a + x.ok + x.failed, 0), failed: mine.reduce((a, x) => a + x.failed, 0), hours: hours(mine), tools: tools.filter((t) => t.system_id === s.id).slice(0, 4) };
    }),
    minutes: Array.from({ length: 60 }, (_, i) => { const m = minutes.find((x) => x.ago === 59 - i); return { ok: m?.ok ?? 0, failed: m?.failed ?? 0 }; }),
  });
}

const streams = new Map<Response, Viewer>();
let closing = false;
/** Server-sent events: one line for every tool call as it starts and ends. */
export async function stream(req: Request, res: Response) {
  if (closing) return void res.destroy();
  const v = await viewer(req);
  if (!v) throw new UserError('This screen is not connected yet.', 401);
  if (streams.size >= MAX_STREAMS) throw new UserError('Too many live screens are open.', 429);
  res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no', connection: 'close' });
  res.flushHeaders();
  streams.set(res, v);
  const seen = () => { if (v.screen) q('update tv_screens set last_seen_at = now() where id=$1', [v.screen]).catch(() => {}); };
  const send = (event: string, data: object) => {
    if (res.writableLength > 1024 * 1024) return void res.destroy(); // The screen stopped reading.
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  // Access is checked again whenever something changes, so a removed screen goes dark at once.
  const recheck = async (event: string) => {
    if (await viewer(req).catch(() => v)) { if (!res.writableEnded) send(event, {}); } else { send('bye', {}); res.end(); }
  };
  const listen = (event: LiveEvent, data: object) => { if (event === 'changed') void recheck(event); else send(event, data); };
  const beat = setInterval(() => void recheck('beat'), 20_000);
  bus.on(v.workspace_id, listen);
  res.on('close', () => { clearInterval(beat); bus.off(v.workspace_id, listen); streams.delete(res); seen(); });
  seen();
  send('beat', {});
}
/** On shutdown, so that screens reconnect to the new process and not to this one. */
export const closeStreams = () => { closing = true; for (const res of streams.keys()) res.end(); };
