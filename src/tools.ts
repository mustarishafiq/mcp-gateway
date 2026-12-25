import { UserError } from './errors.js';

export type JsonSchema = Record<string, any>;
export interface Param {
  /** The name the AI sees. */
  name: string;
  /** The real name in the API. */
  key: string;
  in: 'path' | 'query' | 'header' | 'body' | 'body_root';
  required: boolean;
  schema: JsonSchema;
  /** Fixed value: sent every time and hidden from the AI. */
  fixed?: unknown;
  /** Query arrays are joined with commas instead of repeated. */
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
// Headers controlled by the gateway or the system settings, not by the AI.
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
  if (typeof v !== 'string') throw new UserError(`${label} is required.`);
  if (v.length > max) throw new UserError(`${label} is too long (maximum ${max} characters).`);
  return v.trim();
};

/** Validates a tool coming from the dashboard before it is saved. */
export function parseTool(input: any): ToolDef {
  const name = str(input?.name, 'Tool name', 64);
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(name)) throw new UserError('Tool names can only use letters, numbers, _ and -.');
  const method = str(input.method, 'Method', 10).toUpperCase();
  if (!METHODS.includes(method)) throw new UserError(`Method ${method} is not supported.`);
  const path = str(input.path, 'Path', 1000);
  if (!path.startsWith('/') || /[?#\\\s]/.test(path)) throw new UserError('Path must start with "/" and cannot contain "?" or "#". Add query values as parameters.');
  if (path.split('/').some((s) => /^(\.|%2e){1,2}$/i.test(s))) throw new UserError('Path cannot contain "." or ".." segments.');
  if (!Array.isArray(input.params) || input.params.length > 200) throw new UserError('Parameter list is not valid.');

  const names = new Set<string>();
  const params = input.params.map((p: any): Param => {
    const pname = str(p?.name, 'Parameter name', 64);
    if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(pname)) throw new UserError(`Parameter name "${pname}" can only use letters, numbers, _ . and -.`);
    if (names.has(pname)) throw new UserError(`Parameter "${pname}" is repeated.`);
    names.add(pname);
    if (!['path', 'query', 'header', 'body', 'body_root'].includes(p.in)) throw new UserError(`Invalid location for parameter "${pname}" is not valid.`);
    const key = str(p.key || pname, 'Parameter name in the API', 200);
    if (p.in === 'header' && (RESERVED_HEADERS.has(key.toLowerCase()) || !/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(key)))
      throw new UserError(`Header "${key}" cannot be used as a parameter.`);
    if (p.in.startsWith('body') && (method === 'GET' || method === 'HEAD')) throw new UserError(`${method} cannot have a body.`);
    const schema = p.schema && typeof p.schema === 'object' && !Array.isArray(p.schema) ? p.schema : { type: 'string' };
    return { name: pname, key, in: p.in, required: p.in === 'path' || !!p.required, schema,
      ...(p.fixed !== undefined && p.fixed !== null ? { fixed: p.fixed } : {}), ...(p.csv ? { csv: true } : {}) };
  });
  const inPath = new Set(params.filter((p: Param) => p.in === 'path').map((p: Param) => p.key));
  for (const v of pathVars(path)) if (!inPath.has(v)) throw new UserError(`The path uses {${v}} but there is no path parameter with that name.`);
  if (JSON.stringify(params).length > 200_000) throw new UserError('Parameter schema is too large.');

  return {
    name, method, path, params,
    description: str(input.description ?? '', 'Description', 4000),
    access: input.access === 'read' ? 'read' : 'write',
    body_type: input.body_type === 'form' ? 'form' : 'json',
  };
}
