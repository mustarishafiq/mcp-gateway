import type { NextFunction, Request, Response } from 'express';
import { config } from './config.js';
import { randomToken, safeEqual, sha256 } from './crypto.js';
import { one, q } from './db.js';
import { UserError } from './errors.js';

export interface User { id: string; workspace_id: string; email: string; name: string; role: 'admin' | 'member'; csrf: string }

const COOKIE = config.secureCookies ? '__Host-mcpgw' : 'mcpgw';
const DAYS = 14;
// Lax is required: MCP clients open /authorize from another site.
const cookieOpts = { httpOnly: true, secure: config.secureCookies, sameSite: 'lax' as const, path: '/' };
export const cookie = (req: Request, name: string) =>
  req.headers.cookie?.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
const readCookie = (req: Request) => cookie(req, COOKIE);

export async function startSession(res: Response, userId: string) {
  const id = randomToken();
  await q(`insert into sessions values ($1,$2,$3, now() + make_interval(days => $4))`, [sha256(id), userId, randomToken(), DAYS]);
  res.cookie(COOKIE, id, { ...cookieOpts, maxAge: DAYS * 86_400_000 });
}
export async function endSession(req: Request, res: Response) {
  const id = readCookie(req);
  if (id) await q('delete from sessions where id_hash=$1', [sha256(id)]);
  res.clearCookie(COOKIE, cookieOpts);
}
export async function currentUser(req: Request): Promise<User | undefined> {
  const id = readCookie(req);
  return id ? one<User>(`select u.id, u.workspace_id, u.email, u.name, u.role, s.csrf from sessions s join users u on u.id = s.user_id
    where s.id_hash=$1 and s.expires_at > now() and u.active`, [sha256(id)]) : undefined;
}

export const requireUser = async (req: Request, res: Response, next: NextFunction) => {
  const user = await currentUser(req);
  if (!user) throw new UserError('Please log in.', 401);
  if (req.method !== 'GET' && !safeEqual(String(req.headers['x-csrf-token'] ?? ''), user.csrf)) throw new UserError('Invalid session. Reload the page.', 403);
  res.locals.user = user;
  next();
};
export const requireAdmin = (_req: Request, res: Response, next: NextFunction) => {
  if ((res.locals.user as User).role !== 'admin') throw new UserError('Only admins can do this.', 403);
  next();
};
