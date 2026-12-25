import { parse as parseYaml } from 'yaml';
import { UserError } from './errors.js';
import { METHODS, RESERVED_HEADERS, snake, uniqueName, type JsonSchema, type Param, type ToolDef } from './tools.js';

export interface ImportResult {
  name?: string;
  baseUrl?: string;
  auth?: { type: 'api_key' | 'bearer' | 'basic'; config: Record<string, string> };
  tools: ToolDef[];
  warnings: string[];
}

const KEEP = ['type', 'format', 'description', 'enum', 'const', 'default', 'title', 'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems'];
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.trim().slice(0, n) : '');

/** Collects parameters and gives each one a valid, unique name. */
class ParamList {
  list: Param[] = [];
  private taken = new Set<string>();
  add(p: Omit<Param, 'name'>) {
    if (this.list.some((x) => x.key === p.key && x.in === p.in)) return;
    const clean = p.key.replace(/[^a-zA-Z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '') || 'param';
    const name = uniqueName(this.taken.has(clean) ? `${p.in}_${clean}` : clean, this.taken);
    this.list.push({ name, ...p });
  }
}

const sampleSchema = (v: unknown): JsonSchema => {
  if (Array.isArray(v)) return { type: 'array', items: v.length ? sampleSchema(v[0]) : {} };
  if (isObj(v)) return { type: 'object', properties: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sampleSchema(x)])) };
  if (typeof v === 'number') return { type: 'number' };
  if (typeof v === 'boolean') return { type: 'boolean' };
  return v === null ? {} : { type: 'string' };
};
const withExample = (v: unknown): JsonSchema => {
  const s = sampleSchema(v);
  return v !== '' && v !== null && typeof v !== 'object' ? { ...s, description: `Example: ${String(v).slice(0, 100)}` } : s;
};

function bodyParams(params: ParamList, value: unknown) {
  if (isObj(value)) for (const [k, v] of Object.entries(value)) params.add({ key: k, in: 'body', required: false, schema: withExample(v) });
  else params.add({ key: 'body', in: 'body_root', required: true, schema: sampleSchema(value) });
}

const accessOf = (method: string) => (method === 'GET' || method === 'HEAD' ? 'read' as const : 'write' as const);
const nameFrom = (method: string, path: string) =>
  snake(`${method === 'GET' ? 'get' : method}_${path.replace(/\{([^}]+)\}/g, 'by_$1')}`);

// ---------- OpenAPI 3.x / Swagger 2.0 ----------

function openapi(doc: Record<string, any>, sourceUrl?: string): ImportResult {
  const v2 = String(doc.swagger ?? '').startsWith('2');
  const warnings = new Set<string>();

  const follow = (node: any): any => {
    for (let i = 0; i < 20 && isObj(node) && typeof node.$ref === 'string'; i++) {
      if (!node.$ref.startsWith('#/')) { warnings.add(`External reference "${node.$ref.slice(0, 80)}" was ignored.`); return {}; }
      node = node.$ref.slice(2).split('/').reduce((n: any, k: string) => {
        const key = decodeURIComponent(k).replace(/~1/g, '/').replace(/~0/g, '~');
        return isObj(n) || Array.isArray(n) ? (n as any)[key] : undefined;
      }, doc);
    }
    return node ?? {};
  };

  // Copy the schema into compact JSON Schema. A node budget stops nested schemas from exploding.
  const schema = (raw: any, budget: { n: number }, seen: string[] = []): JsonSchema => {
    if (budget.n-- <= 0 || seen.length > 12) return {};
    const ref = isObj(raw) ? raw.$ref : undefined;
    if (ref && seen.includes(ref)) return { type: 'object' };
    const s = follow(raw);
    if (!isObj(s)) return {};
    const next = [...seen, ref ?? ''];
    const out: JsonSchema = {};
    for (const k of KEEP) if (s[k] !== undefined) out[k] = s[k];
    if (typeof out.description === 'string') out.description = clip(out.description, 500);
    if (s.nullable === true && typeof out.type === 'string') {
      out.type = [out.type, 'null'];
      if (Array.isArray(out.enum) && !out.enum.includes(null)) out.enum = [...out.enum, null];
    }
    if (out.type === 'file') out.type = 'string';
    if (isObj(s.properties)) {
      const props = Object.entries(s.properties).filter(([, p]) => follow(p).readOnly !== true);
      out.properties = Object.fromEntries(props.map(([k, p]) => [k, schema(p, budget, next)]));
      const req = Array.isArray(s.required) ? s.required.filter((r: any) => r in out.properties) : [];
      if (req.length) out.required = req;
      out.type ??= 'object';
    }
    if (s.items) out.items = schema(s.items, budget, next);
    if (isObj(s.additionalProperties)) out.additionalProperties = schema(s.additionalProperties, budget, next);
    else if (typeof s.additionalProperties === 'boolean') out.additionalProperties = s.additionalProperties;
    for (const k of ['oneOf', 'anyOf']) if (Array.isArray(s[k])) out[k] = s[k].map((x: any) => schema(x, budget, next));
    if (Array.isArray(s.allOf)) {
      const parts = s.allOf.map((x: any) => schema(x, budget, next));
      if (parts.every((p: any) => !p.oneOf && !p.anyOf)) {
        for (const p of parts) {
          const { properties, required, ...rest } = p;
          for (const [k, v] of Object.entries(rest)) out[k] ??= v;
          if (properties) out.properties = { ...properties, ...out.properties };
          if (required) out.required = [...new Set([...(out.required ?? []), ...required])];
        }
      } else out.allOf = parts;
    }
    return out;
  };

  const taken = new Set<string>();
  const tools: ToolDef[] = [];
  for (const [rawPath, rawItem] of Object.entries(doc.paths ?? {})) {
    const item = follow(rawItem);
    if (!isObj(item)) continue;
    for (const m of METHODS) {
      const op = item[m.toLowerCase()];
      if (!isObj(op)) continue;
      const label = `${m} ${rawPath}`;
      const params = new ParamList();
      const budget = { n: 1500 };
      let bodyType: 'json' | 'form' = 'json';
      let skip = false;

      const merged = new Map<string, any>();
      for (const p of [...(item.parameters ?? []), ...(op.parameters ?? [])].map(follow)) merged.set(`${p.in}:${p.name}`, p);

      const addBody = (raw: any, required: boolean) => {
        const s = schema(raw, budget);
        if (s.properties && !s.oneOf && !s.anyOf && !s.allOf) {
          for (const [key, ps] of Object.entries(s.properties as Record<string, any>))
            params.add({ key, in: 'body', required: !!s.required?.includes(key), schema: ps });
        } else params.add({ key: 'body', in: 'body_root', required, schema: s });
      };

      const path = rawPath.split(/[?#]/)[0]!;
      for (const p of merged.values()) {
        if (typeof p.name !== 'string') continue;
        if (p.in === 'body') { addBody(p.schema, !!p.required); continue; }
        if (p.in === 'formData') {
          if (p.type === 'file') { skip = true; continue; }
          bodyType = 'form';
          params.add({ key: p.name, in: 'body', required: !!p.required, schema: { ...schema(p, budget), description: clip(p.description, 500) } });
          continue;
        }
        if (!['path', 'query', 'header'].includes(p.in)) continue;
        if (p.in === 'header' && RESERVED_HEADERS.has(p.name.toLowerCase())) continue;
        const s = schema(p.schema ?? (v2 ? p : Object.values(p.content ?? {})[0] as any)?.schema ?? p, budget);
        const description = clip(p.description, 500) || s.description;
        const csv = p.in === 'query' && (v2 ? s.type === 'array' && p.collectionFormat !== 'multi' : p.explode === false);
        params.add({ key: p.name, in: p.in, required: p.in === 'path' || !!p.required, schema: { ...s, ...(description ? { description } : {}) }, ...(csv ? { csv } : {}) });
      }
      for (const v of path.matchAll(/\{([^}]+)\}/g)) params.add({ key: v[1]!, in: 'path', required: true, schema: { type: 'string' } });

      if (op.requestBody && accessOf(m) === 'write') {
        const rb = follow(op.requestBody);
        const content = isObj(rb.content) ? rb.content : {};
        const json = Object.keys(content).find((c) => /[/+]json\b/.test(c)) ?? (content['*/*'] ? '*/*' : undefined);
        if (json) addBody(content[json].schema ?? {}, !!rb.required);
        else if (content['application/x-www-form-urlencoded']) { bodyType = 'form'; addBody(content['application/x-www-form-urlencoded'].schema ?? {}, !!rb.required); }
        else if (Object.keys(content).length) skip = true;
      }
      if (skip) { warnings.add(`${label} was skipped because it needs a file upload or an unsupported format.`); continue; }

      const description = [clip(op.summary, 300), clip(op.description, 1200)].filter((x, i, a) => x && a.indexOf(x) === i).join('\n\n');
      tools.push({
        name: uniqueName(snake(typeof op.operationId === 'string' ? op.operationId : '') || nameFrom(m, path), taken),
        description: (op.deprecated ? '[Deprecated] ' : '') + (description || label),
        method: m, path, access: accessOf(m), params: params.list, body_type: bodyType,
      });
    }
  }

  let baseUrl: string | undefined;
  if (v2) {
    const host = doc.host ?? (sourceUrl && new URL(sourceUrl).host);
    if (host) baseUrl = `${doc.schemes?.includes('http') && !doc.schemes.includes('https') ? 'http' : 'https'}://${host}${doc.basePath ?? ''}`;
  } else {
    const server = doc.servers?.[0];
    const url = String(server?.url ?? '/').replace(/\{([^}]+)\}/g, (_, k) => server?.variables?.[k]?.default ?? k);
    try { baseUrl = new URL(url, sourceUrl).href; } catch { /* relative URL without a source: the admin fills it in */ }
  }

  const schemes = Object.values<any>((v2 ? doc.securityDefinitions : doc.components?.securitySchemes) ?? {}).map(follow);
  let auth: ImportResult['auth'];
  for (const s of schemes) {
    if (s.type === 'apiKey' && s.in !== 'cookie') auth = { type: 'api_key', config: { in: s.in, name: s.name } };
    else if (s.type === 'http' && String(s.scheme).toLowerCase() === 'bearer') auth = { type: 'bearer', config: {} };
    else if (s.type === 'basic' || (s.type === 'http' && String(s.scheme).toLowerCase() === 'basic')) auth = { type: 'basic', config: {} };
    if (auth) break;
  }
  if (!auth && schemes.some((s) => s.type === 'oauth2' || s.type === 'openIdConnect'))
    warnings.add('This API uses OAuth. This version cannot obtain or refresh OAuth tokens for the API; only fixed (Bearer) tokens are supported.');
  return { name: clip(doc.info?.title, 80), baseUrl: baseUrl?.replace(/\/+$/, ''), auth, tools, warnings: [...warnings] };
}

// ---------- Postman ----------

function postman(doc: Record<string, any>): ImportResult {
  const vars = new Map<string, string>((doc.variable ?? []).map((v: any) => [v.key, String(v.value ?? '')]));
  const taken = new Set<string>();
  const warnings = new Set<string>();
  const tools: ToolDef[] = [];
  const bases = new Map<string, number>();
  const expand = (s: string) => s.replace(/\{\{([^}]+)\}\}/g, (m, k) => vars.get(k.trim()) || m);

  const visit = (items: any[], depth: number) => {
    for (const it of items) {
      if (Array.isArray(it?.item)) { if (depth < 20) visit(it.item, depth + 1); continue; }
      const r = it?.request;
      if (!r) continue;
      const req = typeof r === 'string' ? { url: r, method: 'GET' } : r;
      const method = String(req.method ?? 'GET').toUpperCase();
      if (!METHODS.includes(method)) continue;
      const raw = expand(typeof req.url === 'string' ? req.url : req.url?.raw ?? '');
      const [beforeQuery = '', query = ''] = raw.split('#')[0]!.split('?');
      const m = beforeQuery.match(/^(\{\{[^}]+\}\}|(?:https?:\/\/)?[^/]+)(\/.*)?$/);
      if (!m) { warnings.add(`"${clip(it.name, 60)}" was skipped: incomplete URL.`); continue; }
      bases.set(m[1]!, (bases.get(m[1]!) ?? 0) + 1);

      const params = new ParamList();
      const path = (m[2] ?? '/').split('/').map((s) => (s.startsWith(':') && s.length > 1 ? `{${s.slice(1)}}` : s.replace(/\{\{([^}]+)\}\}/g, (_, k) => `{${k.trim()}}`))).join('/');
      const described = new Map((req.url?.variable ?? []).map((v: any) => [v.key, v]));
      for (const v of path.matchAll(/\{([^}]+)\}/g))
        params.add({ key: v[1]!, in: 'path', required: true, schema: { type: 'string', ...(clip((described.get(v[1]!) as any)?.description, 500) ? { description: clip((described.get(v[1]!) as any).description, 500) } : {}) } });
      const queries: any[] = Array.isArray(req.url?.query) ? req.url.query : [...new URLSearchParams(query)].map(([key, value]) => ({ key, value }));
      for (const x of queries) if (x?.key) params.add({ key: x.key, in: 'query', required: false, schema: { type: 'string', description: clip(x.description, 500) || (x.value && !/\{\{/.test(x.value) ? `Example: ${String(x.value).slice(0, 100)}` : '') } });

      let bodyType: 'json' | 'form' = 'json';
      const body = req.body;
      if (body && accessOf(method) === 'write') {
        if (body.mode === 'raw' && body.raw?.trim()) {
          try { bodyParams(params, JSON.parse(expand(body.raw))); }
          catch { params.add({ key: 'body', in: 'body_root', required: true, schema: { type: 'object' } }); }
        } else if (body.mode === 'urlencoded') {
          bodyType = 'form';
          for (const x of body.urlencoded ?? []) if (x?.key) params.add({ key: x.key, in: 'body', required: false, schema: { type: 'string', description: clip(x.description, 500) } });
        } else if (body.mode && body.mode !== 'raw') { warnings.add(`"${clip(it.name, 60)}" was skipped: body type ${body.mode} is not supported yet.`); continue; }
      }
      const d = req.description ?? it.description;
      tools.push({ name: uniqueName(snake(clip(it.name, 100)) || nameFrom(method, path), taken), description: [clip(it.name, 200), clip(typeof d === 'string' ? d : d?.content, 1200)].filter(Boolean).join('\n\n'), method, path, access: accessOf(method), params: params.list, body_type: bodyType });
    }
  };
  visit(doc.item, 0);

  const top = [...bases].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (bases.size > 1) warnings.add(`This collection uses ${bases.size} hosts. A system has only one base URL (${top}).`);
  const baseUrl = top && !top.includes('{{') ? (/^https?:/.test(top) ? top : `https://${top}`) : undefined;
  const a = doc.auth;
  const get = (k: string) => (Array.isArray(a?.[a.type]) ? a[a.type].find((x: any) => x.key === k)?.value : a?.[a?.type]?.[k]);
  const auth: ImportResult['auth'] = a?.type === 'bearer' ? { type: 'bearer' as const, config: {} }
    : a?.type === 'basic' ? { type: 'basic' as const, config: {} }
    : a?.type === 'apikey' ? { type: 'api_key' as const, config: { in: get('in') === 'query' ? 'query' : 'header', name: String(get('key') ?? 'X-API-Key') } } : undefined;
  return { name: clip(doc.info?.name, 80), baseUrl, auth, tools, warnings: [...warnings] };
}

// ---------- cURL ----------

/** Splits a shell command into words. Nothing is ever executed. */
export function shellWords(s: string): string[] {
  const out: string[] = [];
  let cur = '', open = false;
  s = s.replace(/\\\r?\n/g, ' ').replace(/\^\r?\n/g, ' ');
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === "'" || (c === '$' && s[i + 1] === "'")) {
      const ansi = c === '$';
      if (ansi) i++;
      open = true;
      for (i++; i < s.length && s[i] !== "'"; i++) {
        if (ansi && s[i] === '\\') { const e = s[++i]!; cur += ({ n: '\n', t: '\t', r: '\r' } as any)[e] ?? e; } else cur += s[i];
      }
    } else if (c === '"') {
      open = true;
      for (i++; i < s.length && s[i] !== '"'; i++) { if (s[i] === '\\' && '"\\$`'.includes(s[i + 1] ?? '')) i++; cur += s[i]; }
    } else if (c === '\\') { cur += s[++i] ?? ''; open = true; }
    else if (/\s/.test(c)) { if (open) out.push(cur); cur = ''; open = false; }
    else { cur += c; open = true; }
  }
  if (open) out.push(cur);
  return out;
}

function curl(text: string): ImportResult {
  const w = shellWords(text.trim());
  if (w[0] !== 'curl') throw new UserError('The command must start with "curl".');
  const warnings: string[] = [];
  let method = '', url = '', get = false, auth: ImportResult['auth'];
  const data: string[] = [], headers: [string, string][] = [];
  const noValue = new Set(['-s', '-S', '-sS', '-L', '--location', '-k', '--insecure', '-i', '-v', '--compressed', '--silent', '--fail', '-f', '--globoff', '-g']);
  for (let i = 1; i < w.length; i++) {
    let a = w[i]!, value: string | undefined;
    if (/^--[a-z-]+=/.test(a)) { value = a.slice(a.indexOf('=') + 1); a = a.slice(0, a.indexOf('=')); }
    else if (/^-[XHdu]./.test(a)) { value = a.slice(2); a = a.slice(0, 2); }
    const val = () => value ?? w[++i] ?? '';
    if (a === '-X' || a === '--request') method = val().toUpperCase();
    else if (a === '-H' || a === '--header') { const h = val(), k = h.indexOf(':'); if (k > 0) headers.push([h.slice(0, k).trim(), h.slice(k + 1).trim()]); }
    else if (['-d', '--data', '--data-raw', '--data-binary', '--data-ascii', '--json', '--data-urlencode'].includes(a)) {
      data.push(val());
      if (a === '--json') headers.push(['Content-Type', 'application/json']);
    } else if (a === '-u' || a === '--user') auth = { type: 'basic', config: { username: val().split(':')[0]! } };
    else if (a === '-G' || a === '--get') get = true;
    else if (a === '--url') url = val();
    else if (a === '-I' || a === '--head') method = 'HEAD';
    else if (a === '-F' || a === '--form') throw new UserError('cURL commands that upload files (-F) are not supported yet.');
    else if (noValue.has(a)) continue;
    else if (a.startsWith('-')) { if (value === undefined && w[i + 1] && !w[i + 1]!.startsWith('-') && !/^https?:/.test(w[i + 1]!)) i++; }
    else url ||= a;
  }
  let u: URL;
  try { u = new URL(/^https?:\/\//.test(url) ? url : `https://${url}`); } catch { throw new UserError('The cURL command has no valid URL.'); }
  method ||= data.length && !get ? 'POST' : 'GET';
  if (!METHODS.includes(method)) throw new UserError(`Method ${method} is not supported.`);

  const params = new ParamList();
  let bodyType: 'json' | 'form' = 'json';
  const secretish = /^(authorization|cookie|.*(api[-_]?key|token|secret).*)$/i;
  for (const [k, v] of headers) {
    if (/^authorization$/i.test(k)) auth = /^basic /i.test(v) ? { type: 'basic', config: {} } : /^bearer /i.test(v) ? { type: 'bearer', config: {} } : { type: 'api_key', config: { in: 'header', name: k } };
    else if (secretish.test(k)) { if (!/cookie/i.test(k)) auth = { type: 'api_key', config: { in: 'header', name: k } }; }
    else if (!RESERVED_HEADERS.has(k.toLowerCase())) params.add({ key: k, in: 'header', required: false, schema: { type: 'string' }, fixed: v });
  }
  const path = decodeURI(u.pathname).split('/').map((s) => (/^(\d+|[0-9a-f]{8}-[0-9a-f-]{27})$/i.test(s) ? '{id}' : s)).join('/');
  let n = 0;
  const finalPath = path.replace(/\{id\}/g, () => (++n === 1 ? '{id}' : `{id${n}}`));
  for (const v of finalPath.matchAll(/\{([^}]+)\}/g)) params.add({ key: v[1]!, in: 'path', required: true, schema: { type: 'string' } });
  const qs = [...u.searchParams, ...(get ? new URLSearchParams(data.join('&')) : [])];
  for (const [k, v] of qs) {
    if (secretish.test(k)) auth = { type: 'api_key', config: { in: 'query', name: k } };
    else params.add({ key: k, in: 'query', required: false, schema: withExample(v) });
  }
  if (data.length && !get) {
    const raw = data.join('&');
    try { bodyParams(params, JSON.parse(raw)); }
    catch { bodyType = 'form'; bodyParams(params, Object.fromEntries(new URLSearchParams(raw))); }
  }
  if (auth) warnings.push('Credentials in the cURL command were not saved. Enter them under Authentication.');
  const readable = nameFrom(method, finalPath);
  return { name: u.hostname, baseUrl: u.origin, auth, warnings, tools: [{ name: readable.slice(0, 64), description: `${method} ${finalPath}`, method, path: finalPath, access: accessOf(method), params: params.list, body_type: bodyType }] };
}

export function importText(text: string, sourceUrl?: string): ImportResult {
  if (/^\s*curl\s/.test(text)) return curl(text);
  let doc: any;
  try { doc = JSON.parse(text); } catch {
    try { doc = parseYaml(text, { maxAliasCount: 100 }); } catch { throw new UserError('The content is not valid JSON, YAML or a cURL command.'); }
  }
  if (isObj(doc) && (doc.openapi || doc.swagger) && isObj(doc.paths)) return openapi(doc, sourceUrl);
  if (isObj(doc) && Array.isArray(doc.item)) return postman(doc);
  if (isObj(doc?.collection) && Array.isArray(doc.collection.item)) return postman(doc.collection);
  throw new UserError('Unknown format. Use OpenAPI/Swagger, a Postman v2 collection or a cURL command.');
}
