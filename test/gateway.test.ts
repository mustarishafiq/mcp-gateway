import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const PORT = 3977, GW = `http://localhost:${PORT}`, SECRET = 'rahsia-kunci-123456';
process.env.PORT = String(PORT);
process.env.PUBLIC_URL = GW;
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.ALLOWED_PRIVATE_HOSTS = '127.0.0.1';

const { pool, q, migrate } = await import('../src/db.js');
const { createApp } = await import('../src/app.js');
const { setupCodeForTests } = await import('../src/api.js');
const { isPublicAddress, checkUrl } = await import('../src/outbound.js');

let seen: { req: IncomingMessage; body: string }[] = [];
const upstream = createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  seen.push({ req, body });
  if (req.url!.startsWith('/v1/redirect')) return void res.writeHead(302, { location: 'http://example.com/steal' }).end();
  if (req.url!.startsWith('/v1/fail')) return void res.writeHead(422, { 'content-type': 'application/json' }).end('{"message":"stok habis"}');
  if (req.url!.startsWith('/v1/big')) return void res.writeHead(200, { 'content-type': 'text/plain' }).end('x'.repeat(200_000));
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ url: req.url, echo: req.headers['x-api-key'], body }));
});
let server: ReturnType<ReturnType<typeof createApp>['listen']>, base = '';

class Browser {
  cookie = ''; csrf = '';
  async raw(method: string, path: string, body?: unknown, type = 'application/json') {
    const res = await fetch(GW + path, { method, redirect: 'manual', headers: { cookie: this.cookie, 'x-csrf-token': this.csrf, ...(body ? { 'content-type': type } : {}) }, body: body ? (type.includes('json') ? JSON.stringify(body) : String(body)) : undefined });
    const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]!;
    return res;
  }
  async api(method: string, path: string, body?: unknown, expect = [200, 201]) {
    const res = await this.raw(method, `/api${path}`, body), data = await res.json() as any;
    assert.ok(expect.includes(res.status), `${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
    return data;
  }
  async login(email: string, password: string) { await this.api('POST', '/login', { email, password }); this.csrf = (await this.api('GET', '/me')).user.csrf; }
}
const admin = new Browser(), member = new Browser();
let system: any;
const tool = (name: string, method: string, path: string, params: any[] = []) => ({ name, method, path, params, description: name, access: method === 'GET' ? 'read' : 'write', body_type: 'json' });

before(async () => {
  await q('drop schema public cascade; create schema public');
  await migrate(); await migrate();
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/v1`;
  server = createApp().listen(PORT);
  await admin.api('POST', '/setup', { code: 'salah', name: 'A', email: 'a@x.my', workspace: 'X', password: 'katalaluan-panjang' }, [400]);
  await admin.api('POST', '/setup', { code: setupCodeForTests(), name: 'A', email: 'a@x.my', workspace: 'X', password: 'katalaluan-panjang' });
  await admin.api('POST', '/setup', { code: setupCodeForTests(), name: 'B', email: 'b@x.my', workspace: 'X', password: 'katalaluan-panjang' }, [400]);
  admin.csrf = (await admin.api('GET', '/me')).user.csrf;
  const { id } = await admin.api('POST', '/systems', {
    name: 'Kedai Ujian', base_url: base, auth_type: 'api_key', auth_config: { in: 'header', name: 'X-Api-Key' }, secret: SECRET, description: 'Harga dalam sen',
    tools: [
      tool('get_order', 'GET', '/orders/{id}', [{ name: 'id', key: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'tags', key: 'tags[]', in: 'query', schema: { type: 'array' } }, { name: 'shop', key: 'shop', in: 'query', schema: { type: 'string' }, fixed: '9' }]),
      tool('redirect', 'GET', '/redirect'), tool('fail', 'GET', '/fail'), tool('big', 'GET', '/big'),
      tool('create_order', 'POST', '/orders', [{ name: 'sku', key: 'sku', in: 'body', required: true, schema: { type: 'string' } }, { name: 'password', key: 'password', in: 'body', schema: { type: 'string' } }]),
    ],
  });
  system = await admin.api('GET', `/systems/${id}`);
});
after(async () => { server.close(); server.closeAllConnections(); upstream.close(); upstream.closeAllConnections(); await pool.end(); });

async function connect(url: string, token: string) {
  const c = new Client({ name: 't', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }) as any);
  return c;
}

/** Aliran penuh melalui client OAuth rasmi dalam SDK: discovery, DCR, PKCE, tukar kod. */
async function oauthConnect(user: Browser, access: 'read' | 'write') {
  const store: any = {}; let authUrl: URL | undefined;
  const provider: any = {
    redirectUrl: 'http://localhost:9999/cb',
    clientMetadata: { client_name: 'Ujian <b>', redirect_uris: ['http://localhost:9999/cb'], token_endpoint_auth_method: 'none' },
    clientInformation: () => store.client, saveClientInformation: (c: any) => { store.client = c; },
    tokens: () => store.tokens, saveTokens: (t: any) => { store.tokens = t; },
    redirectToAuthorization: (u: URL) => { authUrl = u; }, saveCodeVerifier: (v: string) => { store.v = v; }, codeVerifier: () => store.v,
  };
  const t1 = new StreamableHTTPClientTransport(new URL(system.mcp_url), { authProvider: provider });
  await assert.rejects(new Client({ name: 't', version: '1' }).connect(t1 as any), /Unauthorized/);
  const html = await (await user.raw('GET', authUrl!.pathname + authUrl!.search)).text();
  if (!html.includes('name="decision"')) return { html, store };
  assert.ok(!html.includes('<b>?') && html.includes('Ujian &#60;b&#62;'));
  const form = new URLSearchParams([...html.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n))]));
  form.set('access', access); form.set('decision', 'allow');
  const loc = new URL((await user.raw('POST', '/authorize', form, 'application/x-www-form-urlencoded')).headers.get('location')!);
  const code = loc.searchParams.get('code')!;
  await t1.finishAuth(code);
  const client = new Client({ name: 't', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(system.mcp_url), { authProvider: provider }) as any);
  return { client, store, code, html };
}

const refresh = (store: any, token: string) => fetch(`${GW}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', client_id: store.client.client_id, refresh_token: token }) });

test('kredential tidak pernah dipulangkan dan disimpan encrypted', async () => {
  assert.ok(!JSON.stringify(system).includes(SECRET));
  assert.equal(system.has_secret, true);
  const [row] = await q('select secret_enc from systems');
  assert.ok(!row.secret_enc.includes(SECRET));
});

test('OAuth baca sahaja: panggil API, tool ubah tersembunyi dan disekat', async () => {
  const c = system.tools.find((t: any) => t.name === 'create_order');
  assert.equal(c.enabled, false, 'tool ubah bermula mati');
  await admin.api('POST', `/systems/${system.id}/tools-enabled`, { ids: [c.id], enabled: true });
  const { client, store, code } = await oauthConnect(admin, 'read');
  assert.equal(client!.getInstructions(), 'Harga dalam sen');
  const { tools } = await client!.listTools();
  assert.deepEqual(tools.map((t) => t.name), ['big', 'fail', 'get_order', 'redirect']);
  const get = tools.find((t) => t.name === 'get_order')!;
  assert.deepEqual(Object.keys(get.inputSchema.properties!), ['id', 'tags'], 'nilai tetap disembunyikan');
  await assert.rejects(client!.callTool({ name: 'create_order', arguments: { sku: 'a' } }), /tidak dibenarkan/);

  seen = [];
  const r: any = await client!.callTool({ name: 'get_order', arguments: { id: 'a/b?c', tags: ['x', 'y'] } });
  assert.equal(seen[0]!.req.url, '/v1/orders/a%2Fb%3Fc?tags%5B%5D=x&tags%5B%5D=y&shop=9');
  assert.equal(seen[0]!.req.headers['x-api-key'], SECRET);
  assert.ok(!r.content[0].text.includes(SECRET), 'kredential yang dipantulkan API ditapis');

  // Kod sekali guna
  const again = await fetch(`${GW}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: store.client.client_id, code: code!, code_verifier: store.v, redirect_uri: 'http://localhost:9999/cb' }) });
  assert.equal(again.status, 400);

  // Refresh token bertukar; guna semula yang lama memutuskan sambungan
  const old = store.tokens.refresh_token;
  const fresh: any = await (await refresh(store, old)).json();
  assert.ok(fresh.access_token);
  assert.equal((await refresh(store, old)).status, 400);
  await (await connect(system.mcp_url, fresh.access_token)).close();
  await q(`update tokens set used_at = now() - interval '5 minutes' where used_at is not null`);
  assert.equal((await refresh(store, old)).status, 400);
  await assert.rejects(connect(system.mcp_url, fresh.access_token));
});

test('OAuth baca dan ubah: tulis berjaya, log menapis medan sensitif', async () => {
  const { client } = await oauthConnect(admin, 'write');
  seen = [];
  const r: any = await client!.callTool({ name: 'create_order', arguments: { sku: 'A1', password: 'p4ss' } });
  assert.equal(r.isError, false);
  assert.deepEqual(JSON.parse(seen[0]!.body), { sku: 'A1', password: 'p4ss' });
  const [log] = await admin.api('GET', '/logs');
  const stats = await admin.api('GET', '/stats');
  assert.equal(stats.hours.length, 24);
  assert.equal(stats.hours.reduce((a: number, h: any) => a + h.ok + h.failed, 0), stats.total);
  assert.equal((await admin.api('GET', '/systems'))[0].hours.at(-1), stats.total);
  assert.deepEqual([log.tool_name, log.ok, log.source, log.args], ['create_order', true, 'Ujian <b>', { sku: 'A1', password: '[disembunyikan]' }]);
});

test('input buruk, ralat API, redirect dan jawapan besar', async () => {
  const { token } = await admin.api('POST', '/connections', { system_id: system.id, name: 'T', days: 30, can_write: false });
  const c = await connect(system.mcp_url, token);
  const call = async (name: string, args: any = {}) => { const r: any = await c.callTool({ name, arguments: args }); return [r.isError, r.content[0].text] as [boolean, string]; };
  seen = [];
  assert.match((await call('get_order', { id: '..' }))[1], /tidak sah/);
  assert.match((await call('get_order'))[1], /wajib/);
  assert.match((await call('get_order', { id: '1', shop: '1' }))[1], /tidak dikenali/);
  assert.equal(seen.length, 0);
  assert.deepEqual(await call('fail'), [true, 'API memulangkan ralat HTTP 422.\n{"message":"stok habis"}']);
  assert.match((await call('redirect'))[1], /mengalihkan/);
  const big = await call('big');
  assert.ok(big[1].length < 61_000 && big[1].includes('Dipotong'));
});

test('ahli: akses ikut sistem, bukan admin, dan serta-merta ditarik balik', async () => {
  await admin.api('POST', '/users', { name: 'M', email: 'm@x.my', password: 'katalaluan-ahli', role: 'member', system_ids: [] });
  await member.login('m@x.my', 'katalaluan-ahli');
  assert.deepEqual(await member.api('GET', '/systems'), []);
  await member.api('GET', `/systems/${system.id}`, undefined, [404]);
  await member.api('POST', '/connections', { system_id: system.id, name: 'x' }, [404]);
  assert.match((await oauthConnect(member, 'read')).html, /tiada akses/);

  const u = (await admin.api('GET', '/users')).find((x: any) => x.email === 'm@x.my');
  const save = (o: any) => admin.api('PUT', `/users/${u.id}`, { name: 'M', role: 'member', active: true, system_ids: [system.id], ...o });
  await save({});
  const { token } = await member.api('POST', '/connections', { system_id: system.id, name: 'x' });
  await (await connect(system.mcp_url, token)).close();
  for (const [m, p] of [['POST', '/systems'], ['PUT', `/systems/${system.id}`], ['DELETE', `/systems/${system.id}`], ['GET', '/users'], ['POST', '/import/preview'], ['POST', `/systems/${system.id}/tools-enabled`]] as const) await member.api(m, p, m === 'GET' ? undefined : {}, [403]);
  assert.ok(!JSON.stringify(await member.api('GET', `/systems/${system.id}`)).includes('auth_config'));
  await save({ system_ids: [] });
  await assert.rejects(connect(system.mcp_url, token));
});

test('token satu sistem tidak sah untuk sistem lain, dan sistem mati disekat', async () => {
  const { slug, id } = await admin.api('POST', '/systems', { name: 'Kedai Ujian', base_url: base });
  assert.equal(slug, 'kedai-ujian-2');
  const { token } = await admin.api('POST', '/connections', { system_id: id, name: 'dua' });
  await assert.rejects(connect(system.mcp_url, token));
  await (await connect(`${GW}/mcp/${slug}`, token)).close();
  await admin.api('POST', `/systems/${id}/enabled`, { enabled: false });
  await assert.rejects(connect(`${GW}/mcp/${slug}`, token));
});

test('CSRF, SSRF dan pertukaran hos tanpa kredential disekat', async () => {
  const noCsrf = new Browser(); noCsrf.cookie = admin.cookie;
  await noCsrf.api('POST', '/systems', { name: 'x', base_url: base }, [403]);
  for (const ip of ['127.0.0.1', '10.1.1.1', '169.254.169.254', '192.168.0.1', '::1', '::ffff:10.0.0.1', 'fd00::1', '100.64.0.1', '0.0.0.0']) assert.equal(isPublicAddress(ip), false, ip);
  assert.equal(isPublicAddress('8.8.8.8'), true);
  for (const u of ['http://localhost/', 'http://169.254.169.254/latest', 'http://[::1]/', 'http://2130706434/', 'file:///etc/passwd', 'https://a:b@x.com']) assert.throws(() => checkUrl(u), u);
  // Nama yang resolve ke loopback disekat semasa sambungan
  const { outbound } = await import('../src/outbound.js');
  const { readFileSync } = await import('node:fs');
  const hosts = readFileSync('/etc/hosts', 'utf8');
  const name = hosts.match(/^127\.\S+\s+(?!localhost)(\S+)/m)?.[1];
  if (name) await assert.rejects(outbound(new URL(`http://${name}:${new URL(base).port}/`), {}, 1000), /dalaman/);
  await admin.api('PUT', `/systems/${system.id}`, { name: 'K', base_url: 'https://jahat.example.com', auth_type: 'api_key', auth_config: { in: 'header', name: 'X-Api-Key' } }, [400]);
});

test('pendaftaran client menolak redirect berbahaya', async () => {
  const reg = async (uri: string) => (await fetch(`${GW}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [uri] }) })).status;
  for (const u of ['javascript:alert(1)', 'http://jahat.com/cb', 'data://x', 'https://ok.com/#f']) assert.equal(await reg(u), 400, u);
  for (const u of ['https://claude.ai/api/mcp/auth_callback', 'cursor://anysphere.cursor-mcp/oauth/callback']) assert.equal(await reg(u), 201, u);
});
