import { createHash } from 'node:crypto';
import express, { Router, type Request, type Response } from 'express';
import type { PoolClient } from 'pg';
import { config } from './config.js';
import { randomToken, safeEqual, sha256 } from './crypto.js';
import { one, pool, q, tx } from './db.js';
import type { SystemRow } from './execute.js';
import { RateLimit } from './ratelimit.js';
import { currentUser, type User } from './session.js';

const ACCESS_SECONDS = 3600;
const REFRESH_DAYS = 60;
export const mcpUrl = (slug: string) => `${config.publicUrl}/mcp/${slug}`;
export const metadataUrl = (slug: string) => `${config.publicUrl}/.well-known/oauth-protected-resource/mcp/${slug}`;

export interface Grant { connection_id: string; user_id: string; can_write: boolean; client_name: string }

/** Token hanya sah untuk satu sistem, dan hanya selagi pengguna masih aktif dan masih ada akses. */
export async function authenticate(token: string, systemId: string): Promise<Grant | undefined> {
  return one<Grant>(
    `update connections c set last_used_at = now()
     from tokens t, users u, systems s
     where t.hash=$1 and t.kind='access' and t.expires_at > now() and t.connection_id = c.id
       and c.system_id=$2 and u.id = c.user_id and u.active and s.id = c.system_id and s.workspace_id = u.workspace_id
       and (u.role='admin' or exists (select 1 from user_systems a where a.user_id = u.id and a.system_id = s.id))
     returning c.id connection_id, c.user_id, c.can_write, c.name client_name`,
    [sha256(token), systemId]);
}

export function accessibleSystems(user: Pick<User, 'id' | 'workspace_id' | 'role'>) {
  return q<SystemRow>(
    `select s.*, (select count(*) from systems o where o.workspace_id = s.workspace_id and o.created_at < s.created_at)::int % 6 hue
     from systems s where workspace_id=$1
     and ($2 = 'admin' or exists (select 1 from user_systems a where a.user_id=$3 and a.system_id=s.id)) order by name`,
    [user.workspace_id, user.role, user.id]);
}

async function issueTokens(c: PoolClient, connectionId: string) {
  const access = randomToken('mgw_at_'), refresh = randomToken('mgw_rt_');
  await c.query(`insert into tokens (hash, connection_id, kind, expires_at) values
    ($1,$3,'access', now() + make_interval(secs => $4)), ($2,$3,'refresh', now() + make_interval(days => $5))`,
    [sha256(access), sha256(refresh), connectionId, ACCESS_SECONDS, REFRESH_DAYS]);
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_SECONDS, refresh_token: refresh };
}

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (title: string, body: string) => `<!doctype html><html lang="ms"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><link rel="stylesheet" href="/style.css"></head>
<body><main class="gate"><div class="gate-box">${body}</div></main></body></html>`;
const fail = (res: Response, message: string) =>
  res.status(400).send(page('Tidak dapat disambung', `<h1>Tidak dapat disambung</h1><p>${esc(message)}</p><p>Mulakan semula sambungan daripada aplikasi anda.</p>`));

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
function validRedirect(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 2000) return false;
  try {
    const u = new URL(raw);
    if (u.hash) return false;
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:') return LOOPBACK.includes(u.hostname);
    // Aplikasi desktop seperti Cursor guna skema sendiri.
    return /^[a-z][a-z0-9+.-]*:$/.test(u.protocol) && raw.includes('://') && !/^(javascript|data|vbscript|file|blob|about|ws|wss|ftp):$/.test(u.protocol);
  } catch { return false; }
}
/** Padanan tepat, kecuali port loopback yang boleh berubah (RFC 8252). */
function redirectMatches(registered: string[], given: string) {
  if (registered.includes(given)) return true;
  try {
    const g = new URL(given);
    if (g.protocol !== 'http:' || !LOOPBACK.includes(g.hostname)) return false;
    return registered.some((r) => { const u = new URL(r); u.port = g.port; return u.href === g.href; });
  } catch { return false; }
}

interface Client { id: string; name: string; redirect_uris: string[]; auth_method: string; secret_hash: string | null }
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Semakan yang sama untuk paparan (GET) dan keputusan (POST). */
async function parseAuthorize(p: Record<string, unknown>) {
  const client = await one<Client>('select * from oauth_clients where id=$1', [str(p.client_id)]);
  if (!client) return { error: 'Aplikasi ini tidak dikenali atau pendaftarannya sudah luput.' };
  const redirectUri = str(p.redirect_uri);
  if (!redirectMatches(client.redirect_uris, redirectUri)) return { error: 'Alamat pulang aplikasi tidak sepadan dengan pendaftarannya.' };
  if (p.response_type !== 'code' || p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(str(p.code_challenge)))
    return { error: 'Aplikasi ini tidak menyokong kaedah login yang diperlukan (OAuth dengan PKCE S256).' };
  return { client, redirectUri, challenge: str(p.code_challenge), state: str(p.state), resource: str(p.resource).replace(/\/$/, '') };
}
function back(uri: string, params: Record<string, string>) {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  u.searchParams.set('iss', config.publicUrl);
  return u.href;
}

export const oauth = Router();
const registerLimit = new RateLimit(20, 3600_000);
const tokenLimit = new RateLimit(120, 60_000);

oauth.get('/.well-known/oauth-authorization-server', (_req, res) => {
  res.json({
    issuer: config.publicUrl,
    authorization_endpoint: `${config.publicUrl}/authorize`,
    token_endpoint: `${config.publicUrl}/token`,
    registration_endpoint: `${config.publicUrl}/register`,
    revocation_endpoint: `${config.publicUrl}/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    revocation_endpoint_auth_methods_supported: ['none'],
    authorization_response_iss_parameter_supported: true,
  });
});
oauth.get('/.well-known/oauth-protected-resource/mcp/:slug', async (req, res) => {
  res.json({ resource: mcpUrl(req.params.slug), authorization_servers: [config.publicUrl], bearer_methods_supported: ['header'] });
});

oauth.post('/register', express.json({ limit: '32kb' }), async (req, res) => {
  if (!registerLimit.take(req.ip ?? '')) return void res.status(429).json({ error: 'temporarily_unavailable' });
  const uris = req.body?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 20 || !uris.every(validRedirect))
    return void res.status(400).json({ error: 'invalid_redirect_uri' });
  const method = req.body.token_endpoint_auth_method ?? 'client_secret_basic';
  if (!['none', 'client_secret_post', 'client_secret_basic'].includes(method)) return void res.status(400).json({ error: 'invalid_client_metadata' });
  const id = randomToken('mgw_client_');
  const secret = method === 'none' ? undefined : randomToken('mgw_cs_');
  const name = str(req.body.client_name).replace(/[\p{C}]/gu, '').slice(0, 80) || 'Aplikasi tanpa nama';
  await q('insert into oauth_clients (id, secret_hash, name, redirect_uris, auth_method) values ($1,$2,$3,$4,$5)',
    [id, secret ? sha256(secret) : null, name, JSON.stringify(uris), method]);
  res.status(201).json({
    client_id: id, client_name: name, redirect_uris: uris, token_endpoint_auth_method: method,
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
    client_id_issued_at: Math.floor(Date.now() / 1000), ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
  });
});

oauth.get('/authorize', async (req: Request, res) => {
  const a = await parseAuthorize(req.query as Record<string, unknown>);
  if ('error' in a) return void fail(res, a.error!);
  const user = await currentUser(req);
  if (!user) return void res.redirect(`/?next=${encodeURIComponent(req.originalUrl)}`);

  const systems = (await accessibleSystems(user)).filter((s) => s.enabled && (!a.resource || mcpUrl(s.slug) === a.resource));
  if (!systems.length) return void fail(res, a.resource ? `Akaun ${user.email} tiada akses kepada sistem ini, atau sistem ini dimatikan.` : 'Akaun anda belum ada akses kepada mana-mana sistem.');
  const hidden = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'resource']
    .map((k) => `<input type="hidden" name="${k}" value="${esc(str(req.query[k]))}">`).join('');
  const target = new URL(a.redirectUri);
  res.send(page(`Sambung ${a.client.name}`, `
    <div class="rail" aria-hidden="true"><span class="chip">${esc(a.client.name.slice(0, 1).toUpperCase())}</span><i class="wire live"></i><span class="hub-mini"><i></i><i></i><i></i></span><i class="wire live"></i><span class="plug hue-${systems.length === 1 ? systems[0]!.hue : 1}">${systems.length === 1 ? esc(systems[0]!.name.slice(0, 1).toUpperCase()) : '+'}</span></div>
    <h1>Benarkan ${esc(a.client.name)} guna ${systems.length === 1 ? esc(systems[0]!.name) : 'sistem anda'}?</h1>
    <p>Anda log masuk sebagai <strong>${esc(user.email)}</strong>. Selepas dibenarkan, anda akan dibawa ke <strong>${esc(target.host || target.protocol)}</strong>. Teruskan hanya jika anda sendiri yang memulakan sambungan ini.</p>
    <form method="post" action="/authorize">${hidden}<input type="hidden" name="csrf" value="${esc(user.csrf)}">
      ${systems.length === 1 ? `<input type="hidden" name="system" value="${systems[0]!.id}">`
        : `<label class="field"><span>Sistem</span><select name="system">${systems.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>`}
      <fieldset class="choices"><legend>Apa yang boleh dibuat</legend>
        <label class="choice"><input type="radio" name="access" value="read" checked><span><b>Baca sahaja</b><small>Cari dan lihat data.</small></span></label>
        <label class="choice"><input type="radio" name="access" value="write"><span><b>Baca dan ubah</b><small>Termasuk tool tambah, kemas kini atau padam yang admin hidupkan.</small></span></label>
      </fieldset>
      <div class="actions"><button class="btn primary" name="decision" value="allow">Benarkan</button><button class="btn" name="decision" value="deny">Tolak</button></div>
    </form>`));
});

oauth.post('/authorize', express.urlencoded({ extended: false, limit: '32kb' }), async (req, res) => {
  const a = await parseAuthorize(req.body ?? {});
  if ('error' in a) return void fail(res, a.error!);
  const user = await currentUser(req);
  if (!user || !safeEqual(str(req.body.csrf), user.csrf)) return void fail(res, 'Sesi login anda sudah tamat.');
  if (req.body.decision !== 'allow') return void res.redirect(303, back(a.redirectUri, { error: 'access_denied', state: a.state }));
  const system = (await accessibleSystems(user)).find((s) => s.id === req.body.system && s.enabled && (!a.resource || mcpUrl(s.slug) === a.resource));
  if (!system) return void fail(res, 'Anda tiada akses kepada sistem ini.');
  const code = randomToken();
  await q(`insert into oauth_codes values ($1,$2,$3,$4,$5,$6,$7, now() + interval '2 minutes')`,
    [sha256(code), a.client.id, user.id, system.id, a.redirectUri, a.challenge, req.body.access === 'write']);
  res.redirect(303, back(a.redirectUri, { code, state: a.state }));
});

oauth.post('/token', express.urlencoded({ extended: false, limit: '32kb' }), async (req, res) => {
  res.set('cache-control', 'no-store');
  if (!tokenLimit.take(req.ip ?? '')) return void res.status(429).json({ error: 'temporarily_unavailable' });
  const b = req.body ?? {};
  let clientId = str(b.client_id), secret = str(b.client_secret);
  const basic = req.headers.authorization?.match(/^Basic (.+)$/i);
  if (basic) {
    const [i = '', s = ''] = Buffer.from(basic[1]!, 'base64').toString().split(':');
    try { clientId = decodeURIComponent(i); secret = decodeURIComponent(s); } catch { clientId = ''; }
  }
  const client = await one<Client>('select * from oauth_clients where id=$1', [clientId]);
  if (!client || (client.secret_hash && !safeEqual(sha256(secret), client.secret_hash))) return void res.status(401).json({ error: 'invalid_client' });
  const invalid = (d: string) => void res.status(400).json({ error: 'invalid_grant', error_description: d });

  if (b.grant_type === 'authorization_code') {
    // Kod dipadam serta-merta: sekali guna, walaupun semakan seterusnya gagal.
    const code = await one('delete from oauth_codes where code_hash=$1 and client_id=$2 returning *, expires_at > now() fresh', [sha256(str(b.code)), client.id]);
    if (!code?.fresh || code.redirect_uri !== b.redirect_uri) return invalid('Kod tidak sah atau sudah luput');
    if (createHash('sha256').update(str(b.code_verifier)).digest('base64url') !== code.challenge) return invalid('PKCE gagal');
    const sys = await one<SystemRow>('select * from systems where id=$1', [code.system_id]);
    if (b.resource && sys && mcpUrl(sys.slug) !== str(b.resource).replace(/\/$/, '')) return void res.status(400).json({ error: 'invalid_target' });
    return void res.json(await tx(async (c) => {
      const conn = await c.query('insert into connections (user_id, system_id, client_id, name, can_write) values ($1,$2,$3,$4,$5) returning id',
        [code.user_id, code.system_id, client.id, client.name, code.can_write]);
      return issueTokens(c, conn.rows[0].id);
    }));
  }
  if (b.grant_type === 'refresh_token') {
    const r = await tx(async (c) => {
      const t = (await c.query(`select t.*, t.expires_at > now() fresh, t.used_at < now() - interval '1 minute' stale from tokens t join connections x on x.id = t.connection_id
        where t.hash=$1 and t.kind='refresh' and x.client_id=$2 for update of t`, [sha256(str(b.refresh_token)), client.id])).rows[0];
      if (!t?.fresh) return;
      if (t.used_at) {
        // Token lama diguna semula lama selepas ditukar: anggap dicuri dan putuskan sambungan.
        if (t.stale) await c.query('delete from connections where id=$1', [t.connection_id]);
        return;
      }
      await c.query('update tokens set used_at=now() where hash=$1', [t.hash]);
      return issueTokens(c, t.connection_id);
    });
    return r ? void res.json(r) : invalid('Refresh token tidak sah');
  }
  res.status(400).json({ error: 'unsupported_grant_type' });
});

oauth.post('/revoke', express.urlencoded({ extended: false, limit: '32kb' }), async (req, res) => {
  await pool.query('delete from connections where id = (select connection_id from tokens where hash=$1)', [sha256(str(req.body?.token))]);
  res.status(200).end();
});
