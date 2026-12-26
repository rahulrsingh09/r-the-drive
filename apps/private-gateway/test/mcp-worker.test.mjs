import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createMcpWorker, TOOLS } from '../src/mcp-worker.mjs';

const { privateKey, publicKey } = await generateKeyPair('RS256');
const jwk = await exportJWK(publicKey);
jwk.kid = 'synthetic-key';
const keys = createLocalJWKSet({ keys: [jwk] });
const VEHICLE = '11111111-2222-4333-8444-555555555555';
const env = {
  UPSTREAM_ORIGIN: 'https://synthetic.code.run',
  ACCESS_ISSUER: 'https://synthetic.cloudflareaccess.com',
  ACCESS_AUDIENCE: 'synthetic-audience-1234567890',
  ALLOWED_EMAILS: 'owner@example.test',
  GATEWAY_TOKEN: 'synthetic-gateway-token-abcdefghijklmnopqrstuvwxyz',
  PANDA_API_KEY: 'panda_syntheticintegrationkey0123456789',
};

async function token(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    email: 'owner@example.test', sub: 'owner', iss: env.ACCESS_ISSUER, aud: env.ACCESS_AUDIENCE,
    iat: now, exp: now + 300, ...overrides,
  }).setProtectedHeader({ alg: 'RS256', kid: jwk.kid }).sign(privateKey);
}

function harness(route = defaultRoute) {
  const calls = [];
  const worker = createMcpWorker({
    keySetFor: () => keys,
    upstreamFetch: async request => { calls.push(request); return route(new URL(request.url), request); },
  });
  return { worker, calls };
}

function defaultRoute(url) {
  if (url.pathname === '/v1/vehicles') return Response.json([{ id: VEHICLE, name: 'R2' }]);
  if (url.pathname === `/v1/vehicles/${VEHICLE}/status`) return Response.json({ soc: 72, range_miles: 210 });
  if (url.pathname === `/v1/vehicles/${VEHICLE}/live-session`) return new Response(null, { status: 204 });
  return new Response('missing', { status: 404 });
}

async function rpc(worker, body, assertion, extra = {}) {
  const headers = { 'Content-Type': 'application/json', ...extra };
  if (assertion) headers['Cf-Access-Jwt-Assertion'] = assertion;
  return worker.fetch(new Request('https://r2-mcp.synthetic.workers.dev/mcp', {
    method: 'POST', headers, body: JSON.stringify(body),
  }), env);
}

test('rejects requests without a valid Access assertion', async () => {
  const { worker, calls } = harness();
  assert.equal((await rpc(worker, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 403);
  assert.equal((await rpc(worker, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, await token({ email: 'other@example.test' }))).status, 403);
  assert.equal((await rpc(worker, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, await token({ aud: 'wrong-audience-123456789' }))).status, 403);
  assert.equal(calls.length, 0);
});

test('refuses to run without its secrets', async () => {
  const worker = createMcpWorker({ keySetFor: () => keys, upstreamFetch: async () => { throw new Error('unreachable'); } });
  const request = new Request('https://x.workers.dev/mcp', { method: 'POST' });
  for (const missing of ['PANDA_API_KEY', 'GATEWAY_TOKEN']) {
    const response = await worker.fetch(request.clone(), { ...env, [missing]: undefined });
    assert.equal(response.status, 503);
  }
});

test('initialize and tools/list describe read-only tools only', async () => {
  const { worker } = harness();
  const auth = await token();
  const init = await (await rpc(worker, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, auth)).json();
  assert.equal(init.result.protocolVersion, '2025-06-18');
  const list = await (await rpc(worker, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, auth)).json();
  assert.deepEqual(list.result.tools.map(t => t.name).sort(), Object.keys(TOOLS).sort());
  for (const tool of list.result.tools) assert.equal(tool.annotations.readOnlyHint, true);
  const notification = await rpc(worker, { jsonrpc: '2.0', method: 'notifications/initialized' }, auth);
  assert.equal(notification.status, 202);
});

test('tool calls make only GET requests with the integration key and gateway token', async () => {
  const { worker, calls } = harness();
  const response = await rpc(worker, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_vehicle_status' } }, await token(), { Authorization: 'Bearer oauth:client-token' });
  const body = await response.json();
  assert.deepEqual(JSON.parse(body.result.content[0].text), { soc: 72, range_miles: 210 });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.method, 'GET');
    assert.equal(new URL(call.url).origin, env.UPSTREAM_ORIGIN);
    assert.equal(call.headers.get('Authorization'), `Bearer ${env.PANDA_API_KEY}`);
    assert.equal(call.headers.get('X-Panda-Edge'), env.GATEWAY_TOKEN);
    assert.equal(call.headers.get('Cf-Access-Jwt-Assertion'), null);
  }
});

test('responses and errors never contain the secrets', async () => {
  const auth = await token();
  const { worker } = harness(url => url.pathname === '/v1/vehicles'
    ? Response.json([{ id: VEHICLE }])
    : new Response(`leak ${env.PANDA_API_KEY} ${env.GATEWAY_TOKEN}`, { status: 401 }));
  for (const name of Object.keys(TOOLS)) {
    const text = await (await rpc(worker, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name } }, auth)).text();
    assert.ok(!text.includes(env.PANDA_API_KEY));
    assert.ok(!text.includes(env.GATEWAY_TOKEN));
    assert.match(text, /refused the integration key/);
  }
});

test('no charging session in progress is reported as unavailable', async () => {
  const { worker } = harness();
  const body = await (await rpc(worker, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_live_charging_session' } }, await token())).json();
  assert.deepEqual(JSON.parse(body.result.content[0].text), { available: false });
});

test('unknown tools, bad arguments, other paths and methods are refused', async () => {
  const { worker, calls } = harness();
  const auth = await token();
  const unknown = await (await rpc(worker, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'unlock' } }, auth)).json();
  assert.equal(unknown.error.code, -32602);
  const bad = await (await rpc(worker, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'get_recent_trips', arguments: { days: 9999 } } }, auth)).json();
  assert.equal(bad.error.code, -32602);
  const proto = await (await rpc(worker, { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: '__proto__' } }, auth)).json();
  assert.equal(proto.error.code, -32602);
  assert.equal(calls.length, 0);
  const other = await worker.fetch(new Request('https://x.workers.dev/v1/vehicles', { headers: { 'Cf-Access-Jwt-Assertion': auth } }), env);
  assert.equal(other.status, 404);
  const get = await worker.fetch(new Request('https://x.workers.dev/mcp', { headers: { 'Cf-Access-Jwt-Assertion': auth } }), env);
  assert.equal(get.status, 405);
});

test('history tools bound their query window and size', async () => {
  const { worker, calls } = harness(url => url.pathname === '/v1/vehicles' ? Response.json([{ id: VEHICLE }]) : Response.json([]));
  await rpc(worker, { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'get_recent_trips', arguments: { days: 7, limit: 5 } } }, await token());
  const url = new URL(calls[1].url);
  assert.equal(url.pathname, '/v1/trips');
  assert.equal(url.searchParams.get('vehicle_id'), VEHICLE);
  assert.equal(url.searchParams.get('limit'), '5');
  const span = Date.parse(url.searchParams.get('to')) - Date.parse(url.searchParams.get('from'));
  assert.ok(Math.abs(span - 7 * 86_400_000) < 5_000);
});
