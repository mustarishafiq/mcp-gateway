import assert from 'node:assert/strict';
import test from 'node:test';
import { importText } from '../src/importers.js';
import { inputSchema, parseTool } from '../src/tools.js';

test('OpenAPI 3: $ref, recursion, nullable, readOnly, auth and odd parameter names', () => {
  const r = importText(JSON.stringify({
    openapi: '3.0.1', info: { title: 'Shop' }, servers: [{ url: '/v1' }],
    components: {
      securitySchemes: { k: { type: 'apiKey', in: 'header', name: 'X-Key' } },
      schemas: { Node: { type: 'object', required: ['name', 'id'], properties: { id: { type: 'integer', readOnly: true }, name: { type: 'string', nullable: true }, child: { $ref: '#/components/schemas/Node' } } } },
    },
    paths: {
      '/items/{id}': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        get: { operationId: 'getItemByID', summary: 'One item', parameters: [{ name: 'filter[status]', in: 'query', schema: { type: 'string' } }, { name: 'Authorization', in: 'header', schema: { type: 'string' } }] },
        put: { requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Node' } } } } },
      },
      '/upload': { post: { requestBody: { content: { 'multipart/form-data': { schema: {} } } } } },
    },
  }), 'https://api.shop.example/docs/openapi.json');
  assert.equal(r.baseUrl, 'https://api.shop.example/v1');
  assert.deepEqual(r.auth, { type: 'api_key', config: { in: 'header', name: 'X-Key' } });
  const [get, put] = r.tools;
  assert.equal(get!.name, 'get_item_by_id');
  assert.deepEqual(get!.params.map((p) => [p.name, p.key]), [['id', 'id'], ['filter_status', 'filter[status]']]);
  assert.equal(put!.access, 'write');
  const s = inputSchema(put!.params);
  assert.deepEqual(s.required, ['id', 'name']);
  assert.deepEqual(s.properties.name.type, ['string', 'null']);
  assert.equal(s.properties.child.type, 'object');
  assert.equal(r.tools.length, 2);
  assert.match(r.warnings.join(), /upload/);
  r.tools.forEach(parseTool);
});

test('Swagger 2 in YAML', () => {
  const r = importText(`
swagger: "2.0"
info: {title: Old}
host: old.example
basePath: /api
paths:
  /orders:
    get:
      parameters: [{name: ids, in: query, type: array, items: {type: string}}]
    post:
      parameters: [{name: b, in: body, schema: {type: object, required: [sku], properties: {sku: {type: string}}}}]
`);
  assert.equal(r.baseUrl, 'https://old.example/api');
  assert.equal(r.tools[0]!.params[0]!.csv, true);
  assert.deepEqual(r.tools[1]!.params[0], { name: 'sku', key: 'sku', in: 'body', required: true, schema: { type: 'string' } });
});

test('Postman: folders, variables and body', () => {
  const r = importText(JSON.stringify({
    info: { name: 'P' }, variable: [{ key: 'base', value: 'https://p.my/v2' }], auth: { type: 'bearer', bearer: [{ key: 'token', value: 'SECRET' }] },
    item: [{ name: 'F', item: [{ name: 'Create Order', request: { method: 'POST', url: { raw: '{{base}}/shops/:shop/orders?dry=1' }, body: { mode: 'raw', raw: '{"qty":1}' } } }] }],
  }));
  assert.equal(r.baseUrl, 'https://p.my');
  assert.equal(r.tools[0]!.name, 'create_order');
  assert.equal(r.tools[0]!.path, '/v2/shops/{shop}/orders');
  assert.deepEqual(r.tools[0]!.params.map((p) => p.in), ['path', 'query', 'body']);
  assert.ok(!JSON.stringify(r).includes('SECRET'));
});

test('cURL: credentials never reach the tool', () => {
  const r = importText(`curl -X POST 'https://api.x.my/orders/123?api_key=K3Y' \\\n -H 'Authorization: Bearer SECRET' -H "X-Shop: 9" --data-raw '{"note":"it'\\''s ok","qty":2}'`);
  assert.equal(r.tools[0]!.path, '/orders/{id}');
  assert.deepEqual(r.tools[0]!.params.map((p) => p.name), ['X-Shop', 'id', 'note', 'qty']);
  assert.ok(!/SECRET|K3Y/.test(JSON.stringify(r)));
});
