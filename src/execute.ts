import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import { decrypt } from './crypto.js';
import { q } from './db.js';
import { UserError } from './errors.js';
import { publish } from './live.js';
import { outbound } from './outbound.js';
import { type Param, type ToolDef } from './tools.js';

export interface SystemRow {
  id: string; workspace_id: string; slug: string; name: string; description: string; base_url: string;
  auth_type: 'none' | 'api_key' | 'bearer' | 'basic'; auth_config: Record<string, string>; secret_enc: string | null;
  headers: Record<string, string>; enabled: boolean;
  /** Dashboard colour slot; follows the order systems were created. */
  hue?: number;
}
export type ToolRow = ToolDef & { id: string; system_id: string; enabled: boolean };
export interface CallResult { ok: boolean; status: number | null; text: string; image?: { data: string; mimeType: string } }

const scalar = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v));

export function buildRequest(system: SystemRow, secret: string, tool: ToolDef, args: Record<string, unknown>) {
  const visible = new Set(tool.params.filter((p) => p.fixed === undefined).map((p) => p.name));
  const unknown = Object.keys(args).filter((k) => !visible.has(k));
  if (unknown.length) throw new UserError(`Unknown parameters: ${unknown.join(', ')}. Allowed: ${[...visible].join(', ') || '(none)'}.`);
  const value = (p: Param) => (p.fixed !== undefined ? p.fixed : args[p.name]);
  const missing = tool.params.filter((p) => p.required && value(p) === undefined).map((p) => p.name);
  if (missing.length) throw new UserError(`Missing required parameters: ${missing.join(', ')}.`);

  const base = new URL(system.base_url);
  const basePath = base.pathname.replace(/\/+$/, '');
  const path = tool.path.replace(/\{([^{}]+)\}/g, (_, key) => {
    const p = tool.params.find((x) => x.in === 'path' && x.key === key)!;
    const s = scalar(value(p));
    // "." and ".." are normalised by URL and could steer the request to another endpoint.
    if (!s || /^\.{1,2}$/.test(s)) throw new UserError(`Value of "${p.name}" is not valid in a path.`);
    return encodeURIComponent(s);
  });
  const url = new URL(base.origin + basePath + path);
  if (url.origin !== base.origin || !url.pathname.startsWith(`${basePath}/`)) throw new UserError('The path is outside the base URL of the system.');

  const headers: Record<string, string> = { accept: 'application/json, text/*;q=0.9, */*;q=0.5', 'user-agent': 'mcp-gateway', ...system.headers };
  const body: Record<string, unknown> = {};
  let root: unknown;
  for (const p of tool.params) {
    const v = value(p);
    if (v === undefined || p.in === 'path') continue;
    if (p.in === 'query') {
      if (Array.isArray(v) && !p.csv) for (const x of v) url.searchParams.append(p.key, scalar(x));
      else if (v !== null) url.searchParams.set(p.key, Array.isArray(v) ? v.map(scalar).join(',') : scalar(v));
    } else if (p.in === 'header') {
      const s = scalar(v);
      if (/[^\t\x20-\x7e\x80-\xff]/.test(s)) throw new UserError(`Value of "${p.name}" is not valid in a header.`);
      headers[p.key.toLowerCase()] = s;
    } else if (p.in === 'body') body[p.key] = v;
    else root = v;
  }

  const payload = root !== undefined ? root : Object.keys(body).length ? body : undefined;
  let bodyText: string | undefined;
  if (payload !== undefined) {
    if (tool.body_type === 'form') {
      const form = new URLSearchParams();
      for (const [k, v] of Object.entries(payload as object)) for (const x of Array.isArray(v) ? v : [v]) form.append(k, scalar(x));
      bodyText = form.toString();
      headers['content-type'] = 'application/x-www-form-urlencoded';
    } else { bodyText = JSON.stringify(payload); headers['content-type'] = 'application/json'; }
  }

  // Credentials go in last so that no parameter can override them.
  const c = system.auth_config;
  if (system.auth_type === 'bearer') headers.authorization = `Bearer ${secret}`;
  if (system.auth_type === 'basic') headers.authorization = `Basic ${Buffer.from(`${c.username ?? ''}:${secret}`).toString('base64')}`;
  if (system.auth_type === 'api_key') {
    if (c.in === 'query') url.searchParams.set(c.name!, secret);
    else headers[c.name!.toLowerCase()] = `${c.prefix ? `${c.prefix} ` : ''}${secret}`;
  }
  return { url, method: tool.method, headers, body: bodyText };
}

function redactor(system: SystemRow, secret: string) {
  if (secret.length < 6) return (s: string) => s;
  const forms = [...new Set([Buffer.from(`${system.auth_config.username ?? ''}:${secret}`).toString('base64'), encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1), secret])];
  return (s: string) => forms.reduce((t, f) => t.replaceAll(f, '[hidden]'), s);
}

const SENSITIVE = /pass(word|wd|code)?$|secret|token|authorization|api[-_]?key|(^|[_-])(pin|otp|cvv|cvc)($|[_-])|card[-_]?n(o|um)/i;
export function redactArgs(v: unknown, depth = 0): unknown {
  if (depth > 6) return '…';
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => redactArgs(x, depth + 1));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SENSITIVE.test(k) ? '[hidden]' : redactArgs(x, depth + 1)]));
  return typeof v === 'string' && v.length > 500 ? `${v.slice(0, 500)}…` : v;
}

export async function callTool(system: SystemRow, tool: ToolRow, args: Record<string, unknown>, by: { userId: string; source: string }): Promise<CallResult> {
  const started = performance.now();
  const live = { key: randomUUID(), system_id: system.id, system_name: system.name, app: by.source, tool: tool.name };
  publish(system.workspace_id, 'start', live);
  let result: CallResult;
  let clean = (s: string) => s;
  try {
    const secret = system.secret_enc ? decrypt(system.secret_enc, system.id) : '';
    if (system.auth_type !== 'none' && !secret) throw new UserError('The API credential for this system has not been set.');
    clean = redactor(system, secret);
    const { url, ...init } = buildRequest(system, secret, tool, args);
    const res = await outbound(url, init, 5 * 1024 * 1024);
    const ok = res.status >= 200 && res.status < 300;
    const type = res.contentType.split(';')[0]!.trim().toLowerCase();
    if (ok && /^image\/(png|jpeg|gif|webp)$/.test(type) && !res.truncated && res.body.length < 1024 * 1024) {
      result = { ok, status: res.status, text: `Image ${type}, ${res.body.length} bytes.`, image: { data: res.body.toString('base64'), mimeType: type } };
    } else if (type && !/^text\/|json|xml|javascript|x-www-form-urlencoded|yaml/.test(type)) {
      result = { ok, status: res.status, text: `The API returned a file of type ${type} (${res.body.length} bytes) that cannot be shown as text.` };
    } else {
      let text = res.body.toString('utf8');
      if (!res.truncated) try { text = JSON.stringify(JSON.parse(text)); } catch { /* not JSON */ }
      text = clean(text);
      const max = config.maxResultChars;
      if (text.length > max || res.truncated)
        text = `${text.slice(0, max)}\n\n[Truncated: the response is too large. Use filters, a limit or a smaller page.]`;
      result = { ok, status: res.status, text: ok ? text || `Success (HTTP ${res.status}, no content).` : `The API returned HTTP error ${res.status}.\n${text}`.trim() };
    }
  } catch (e) {
    if (!(e instanceof UserError)) console.error('Error while running a tool:', e instanceof Error ? clean(e.message) : e);
    result = { ok: false, status: null, text: e instanceof UserError ? clean(e.message) : 'Internal gateway error. Check the server log.' };
  }
  const ms = Math.round(performance.now() - started);
  await q(
    `insert into audit_logs (workspace_id, system_id, user_id, system_name, tool_name, source, access, request, args, status, ok, error, duration_ms)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [system.workspace_id, system.id, by.userId, system.name, tool.name, by.source, tool.access, `${tool.method} ${tool.path}`,
      clean(JSON.stringify(redactArgs(args))).replaceAll('\\u0000', ''), result.status, result.ok, result.ok ? null : result.text.slice(0, 500).replaceAll('\0', ''), ms],
  );
  publish(system.workspace_id, 'end', { ...live, ok: result.ok, ms });
  return result;
}
