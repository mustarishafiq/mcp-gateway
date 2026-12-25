import { UserError } from './errors.js';

export type JsonSchema = Record<string, any>;
export interface Param {
  /** Nama yang AI nampak. */
  name: string;
  /** Nama sebenar dalam API. */
  key: string;
  in: 'path' | 'query' | 'header' | 'body' | 'body_root';
  required: boolean;
  schema: JsonSchema;
  /** Nilai tetap: dihantar setiap kali dan disembunyikan daripada AI. */
  fixed?: unknown;
  /** Array dalam query digabung dengan koma dan bukan diulang. */
  csv?: boolean;
}
export interface ToolDef {
  name: string;
  description: string;
  method: string;
  path: string;
  access: 'read' | 'write';
  params: Param[];
  body_type: 'json' | 'form';
}

export const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];
// Header yang dikawal oleh gateway atau tetapan sistem, bukan oleh AI.
export const RESERVED_HEADERS = new Set(['authorization', 'proxy-authorization', 'cookie', 'host', 'content-length', 'content-type',
  'transfer-encoding', 'connection', 'accept', 'user-agent', 'accept-encoding', 'expect', 'upgrade', 'te', 'trailer', 'keep-alive']);

export const snake = (s: string) =>
  s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();

export function uniqueName(base: string, taken: Set<string>, max = 64): string {
  const root = base.slice(0, max) || 'tool';
  let name = root;
  for (let i = 2; taken.has(name); i++) name = `${root.slice(0, max - String(i).length - 1)}_${i}`;
  taken.add(name);
  return name;
}

export const pathVars = (path: string) => [...path.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]!);

export function inputSchema(params: Param[]): JsonSchema {
  const visible = params.filter((p) => p.fixed === undefined);
  return {
    type: 'object',
    properties: Object.fromEntries(visible.map((p) => [p.name, p.schema])),
    required: visible.filter((p) => p.required).map((p) => p.name),
    additionalProperties: false,
  };
}

const str = (v: unknown, label: string, max: number) => {
  if (typeof v !== 'string') throw new UserError(`${label} diperlukan.`);
  if (v.length > max) throw new UserError(`${label} terlalu panjang (maksimum ${max} aksara).`);
  return v.trim();
};

/** Semak tool yang datang daripada dashboard sebelum disimpan. */
export function parseTool(input: any): ToolDef {
  const name = str(input?.name, 'Nama tool', 64);
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(name)) throw new UserError('Nama tool hanya boleh guna huruf, nombor, _ dan -.');
  const method = str(input.method, 'Method', 10).toUpperCase();
  if (!METHODS.includes(method)) throw new UserError(`Method ${method} tidak disokong.`);
  const path = str(input.path, 'Path', 1000);
  if (!path.startsWith('/') || /[?#\\\s]/.test(path)) throw new UserError('Path mesti bermula dengan "/" dan tanpa "?" atau "#". Letak query sebagai parameter.');
  if (path.split('/').some((s) => /^(\.|%2e){1,2}$/i.test(s))) throw new UserError('Path tidak boleh mengandungi "." atau "..".');
  if (!Array.isArray(input.params) || input.params.length > 200) throw new UserError('Senarai parameter tidak sah.');

  const names = new Set<string>();
  const params = input.params.map((p: any): Param => {
    const pname = str(p?.name, 'Nama parameter', 64);
    if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(pname)) throw new UserError(`Nama parameter "${pname}" hanya boleh guna huruf, nombor, _ . dan -.`);
    if (names.has(pname)) throw new UserError(`Parameter "${pname}" berulang.`);
    names.add(pname);
    if (!['path', 'query', 'header', 'body', 'body_root'].includes(p.in)) throw new UserError(`Lokasi parameter "${pname}" tidak sah.`);
    const key = str(p.key || pname, 'Nama parameter dalam API', 200);
    if (p.in === 'header' && (RESERVED_HEADERS.has(key.toLowerCase()) || !/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(key)))
      throw new UserError(`Header "${key}" tidak boleh dijadikan parameter.`);
    if (p.in.startsWith('body') && (method === 'GET' || method === 'HEAD')) throw new UserError(`${method} tidak boleh ada body.`);
    const schema = p.schema && typeof p.schema === 'object' && !Array.isArray(p.schema) ? p.schema : { type: 'string' };
    return { name: pname, key, in: p.in, required: p.in === 'path' || !!p.required, schema,
      ...(p.fixed !== undefined && p.fixed !== null ? { fixed: p.fixed } : {}), ...(p.csv ? { csv: true } : {}) };
  });
  const inPath = new Set(params.filter((p: Param) => p.in === 'path').map((p: Param) => p.key));
  for (const v of pathVars(path)) if (!inPath.has(v)) throw new UserError(`Path guna {${v}} tetapi tiada parameter path dengan nama itu.`);
  if (JSON.stringify(params).length > 200_000) throw new UserError('Skema parameter terlalu besar.');

  return {
    name, method, path, params,
    description: str(input.description ?? '', 'Penerangan', 4000),
    access: input.access === 'read' ? 'read' : 'write',
    body_type: input.body_type === 'form' ? 'form' : 'json',
  };
}
