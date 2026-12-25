import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js';
import express, { Router } from 'express';
import { one, q } from './db.js';
import { callTool, type SystemRow, type ToolRow } from './execute.js';
import { authenticate, metadataUrl } from './oauth.js';
import { RateLimit } from './ratelimit.js';
import { inputSchema } from './tools.js';

export const mcp = Router();
const limit = new RateLimit(120, 60_000);

mcp.all('/mcp/:slug', express.json({ limit: '2mb' }), async (req, res) => {
  const system = await one<SystemRow>('select * from systems where slug=$1', [req.params.slug]);
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  const grant = system && token ? await authenticate(token, system.id) : undefined;
  if (!system || !grant) {
    res.set('www-authenticate', `Bearer ${token ? 'error="invalid_token", ' : ''}resource_metadata="${metadataUrl(String(req.params.slug))}"`);
    return void res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Login required' } });
  }
  const refuse = (status: number, message: string) => void res.status(status).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message } });
  if (!system.enabled) return refuse(403, 'This system has been turned off by an admin');
  // The gateway is stateless: there is no server stream, so only POST is needed.
  if (req.method !== 'POST') { res.set('allow', 'POST'); return refuse(405, 'Use POST'); }
  if (!limit.take(grant.connection_id)) { res.set('retry-after', '60'); return refuse(429, 'Too many requests. Try again shortly.'); }

  const server = new Server(
    { name: system.slug, title: system.name, version: '1.0.0' },
    { capabilities: { tools: {} }, ...(system.description ? { instructions: system.description } : {}) });

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = await q<ToolRow>(`select * from tools where system_id=$1 and enabled and ($2 or access='read') order by name`, [system.id, grant.can_write]);
    return {
      tools: tools.map((t) => ({
        name: t.name, description: t.description, inputSchema: inputSchema(t.params) as any,
        annotations: { readOnlyHint: t.access === 'read', destructiveHint: t.access === 'write' && t.method !== 'POST', openWorldHint: true },
      })),
    };
  });
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const tool = await one<ToolRow>(`select * from tools where system_id=$1 and name=$2 and enabled and ($3 or access='read')`, [system.id, params.name, grant.can_write]);
    if (!tool) throw new McpError(ErrorCode.InvalidParams, `Tool "${params.name}" does not exist or is not allowed for this connection`);
    const r = await callTool(system, tool, params.arguments ?? {}, { userId: grant.user_id, source: grant.client_name });
    return { isError: !r.ok, content: [{ type: 'text' as const, text: r.text }, ...(r.image ? [{ type: 'image' as const, ...r.image }] : [])] };
  });

  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { void transport.close(); void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
