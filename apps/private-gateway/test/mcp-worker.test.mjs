import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { readFileSync } from 'node:fs';
import { createMcpWorker, createUsageGuard, resetVehicleCache, TOOLS, CALLS_PER_DAY, CALLS_PER_MINUTE } from '../src/mcp-worker.mjs';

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

function harness(route = defaultRoute, guard = createUsageGuard()) {
  resetVehicleCache();
  const calls = [];
  const worker = createMcpWorker({
    guard,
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
  assert.deepEqual(JSON.parse(body.result.content[0].text), { range_miles: 210 });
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

// Every field the reviewed API routes can return that would reveal where the car is or has been,
// who or what it is, or whether it is locked. None of these may ever leave the Worker.
const SENSITIVE = {
  latitude: 37.7749, longitude: -122.4194, heading_deg: 90, speed_mph: 41, altitude_m: 12,
  location_ts: '2026-12-26T00:00:00Z', location_lat: 37.7, location_lng: -122.4,
  source_location_lat: 37.7, source_location_lng: -122.4, start_lat: 37.7, start_lng: -122.4,
  end_lat: 37.8, end_lng: -122.3, start_place: 'Home', end_place: 'Office', start_address: '1 Main St',
  end_address: '2 Market St', location_name: 'Home', is_home: true, rivian_city: 'Palo Alto',
  charger_id: 'chg-1', vin: '7FCTGAAL0NN000001', name: 'My R2', doors_locked: true,
  door_front_left_locked: true, closure_frunk_locked: false, alarm_active: false,
  gear_guard_locked: true, gear_guard_video_status: 'on', open_closures: ['frunk'],
  tags: [{ name: 'Commute' }], rivian_schedule_id: 'rs-1', id: '99999999-2222-4333-8444-555555555555',
};
const SENSITIVE_STRINGS = ['37.7', '-122.4', 'Home', 'Office', 'Main St', 'Market St', 'Palo Alto',
  '7FCTGAAL0NN000001', 'My R2', 'Commute', 'chg-1', 'frunk', 'rs-1', '99999999-2222'];

function leakyRoute(url) {
  if (url.pathname === '/v1/vehicles') return Response.json([{ id: VEHICLE, ...SENSITIVE, id: VEHICLE }]);
  const row = { ...SENSITIVE, battery_level: 72, kwh_added: 30, distance_miles: 12, ts: '2026-12-26T01:00:00Z' };
  const body = {
    vehicle: { ...SENSITIVE }, latest: { ...SENSITIVE, twelve_volt_health: 'ok' }, closures: { ...SENSITIVE },
    tires: { ...SENSITIVE, tire_fl_psi: 48 }, runtime: { ...SENSITIVE }, software_history: [{ ...SENSITIVE, version: '2026.48' }],
    extended_telemetry: { network: { ...SENSITIVE }, cold_weather: { ...SENSITIVE, available_soc_pct: 90 } },
    occurrence: { days: ['mon'], ...SENSITIVE, nested: { ...SENSITIVE } }, comfort_settings: { ...SENSITIVE, cabin_temp_c: 21 },
    data: [row, row], items: [row], total: 2, ...row,
  };
  return Response.json(url.pathname.endsWith('/departure-schedules') || url.pathname === '/v1/battery/mileage' ? [body, body] : body);
}

// Location fields the owner chose to share, and the only tool allowed to return each group.
const LOCATION_BY_TOOL = {
  get_vehicle_status: ['latitude', 'longitude', 'location_ts'],
  get_recent_charging_sessions: ['location_name', 'location_lat', 'location_lng', 'is_home'],
  get_recent_trips: ['start_place', 'end_place', 'start_address', 'end_address', 'start_lat', 'start_lng', 'end_lat', 'end_lng'],
};
const SHARED_LOCATION = new Set(Object.values(LOCATION_BY_TOOL).flat());
const NEVER_STRINGS = ['Palo Alto', '7FCTGAAL0NN000001', 'My R2', 'Commute', 'chg-1', 'frunk', 'rs-1', '99999999-2222'];

test('VIN, name, lock state, speed, heading and IDs never leave the Worker; location only where shared', async () => {
  const auth = await token();
  for (const name of Object.keys(TOOLS)) {
    const { worker } = harness(leakyRoute);
    const body = await (await rpc(worker, { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name } }, auth)).json();
    assert.equal(body.result.isError, false, name);
    const text = body.result.content.map(c => c.text).join('\n');
    const allowed = new Set(LOCATION_BY_TOOL[name] ?? []);
    for (const key of Object.keys(SENSITIVE)) {
      if (allowed.has(key)) continue;
      assert.ok(!text.includes(`"${key}"`), `${name} leaked ${key}`);
    }
    for (const value of NEVER_STRINGS) assert.ok(!text.includes(value), `${name} leaked ${value}`);
    if (allowed.size === 0) {
      for (const value of SENSITIVE_STRINGS) assert.ok(!text.includes(value), `${name} leaked ${value}`);
    }
  }
});

test('shared location comes through for the car, trips and charging sessions', async () => {
  const auth = await token();
  const { worker } = harness(leakyRoute);
  const call = async (name) => JSON.parse((await (await rpc(worker, { jsonrpc: '2.0', id: 15, method: 'tools/call', params: { name } }, auth)).json()).result.content[0].text);
  const status = await call('get_vehicle_status');
  assert.equal(status.latitude, 37.7749);
  assert.equal(status.longitude, -122.4194);
  assert.equal(status.heading_deg, undefined);
  assert.equal(status.speed_mph, undefined);
  const trip = (await call('get_recent_trips')).items[0];
  assert.equal(trip.start_place, 'Home');
  assert.equal(trip.end_address, '2 Market St');
  assert.equal(trip.end_lat, 37.8);
  const session = (await call('get_recent_charging_sessions')).items[0];
  assert.equal(session.location_name, 'Home');
  assert.equal(session.is_home, true);
  assert.equal(session.source_location_lat, undefined);
  assert.ok(SHARED_LOCATION.has('location_lat'));
});

test('allowlisted fields still come through', async () => {
  const auth = await token();
  const { worker } = harness(leakyRoute);
  const status = JSON.parse((await (await rpc(worker, { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'get_vehicle_status' } }, auth)).json()).result.content[0].text);
  assert.equal(status.battery_level, 72);
  const trips = JSON.parse((await (await rpc(worker, { jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'get_recent_trips' } }, auth)).json()).result.content[0].text);
  assert.equal(trips.total, 2);
  assert.equal(trips.items[0].distance_miles, 12);
  const schedules = JSON.parse((await (await rpc(worker, { jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: 'get_departure_schedules' } }, auth)).json()).result.content[0].text);
  assert.deepEqual(schedules[0].occurrence.days, ['mon']);
  assert.equal(schedules[0].comfort_settings.cabin_temp_c, 21);
});

test('usage guard refuses calls past the per-minute and per-day caps without calling upstream', async () => {
  let now = Date.parse('2026-12-26T10:00:00Z');
  const guard = createUsageGuard(() => now);
  const { worker, calls } = harness(defaultRoute, guard);
  const auth = await token();
  const call = () => rpc(worker, { jsonrpc: '2.0', id: 14, method: 'tools/call', params: { name: 'get_vehicle_status' } }, auth).then(r => r.json());
  for (let i = 0; i < CALLS_PER_MINUTE; i += 1) assert.equal((await call()).result.isError, false);
  const upstreamBefore = calls.length;
  const refused = await call();
  assert.equal(refused.result.isError, true);
  assert.match(refused.result.content[0].text, /Usage limit/);
  assert.equal(calls.length, upstreamBefore);
  // Each tool call makes at most two upstream requests, far under the 50-subrequest limit.
  assert.ok(upstreamBefore <= CALLS_PER_MINUTE + 1);
  let allowed = CALLS_PER_MINUTE;
  while (allowed < CALLS_PER_DAY) {
    now += 60_000;
    for (let i = 0; i < CALLS_PER_MINUTE && allowed < CALLS_PER_DAY; i += 1, allowed += 1) assert.equal(guard.take(), true);
  }
  now += 60_000;
  assert.equal(guard.take(), false, 'daily cap holds');
  now = Date.parse('2026-12-27T00:00:30Z');
  assert.equal(guard.take(), true, 'resets at midnight UTC');
});

test('example config enables no paid or stateful features', () => {
  const config = JSON.parse(readFileSync(new URL('../wrangler.mcp.example.json', import.meta.url), 'utf8'));
  for (const key of ['kv_namespaces', 'durable_objects', 'd1_databases', 'r2_buckets', 'queues', 'triggers',
    'ai', 'browser', 'analytics_engine_datasets', 'services', 'workflows', 'vectorize', 'hyperdrive', 'limits']) {
    assert.equal(Object.hasOwn(config, key), false, key);
  }
  assert.equal(config.preview_urls, false);
  assert.equal(config.observability.enabled, false);
  for (const secret of ['PANDA_API_KEY', 'GATEWAY_TOKEN']) assert.equal(Object.hasOwn(config.vars, secret), false);
});

function connectionRoute(status, counter) {
  return url => {
    if (url.pathname === '/v1/vehicles') return Response.json([{ id: VEHICLE }]);
    if (url.pathname === `/v1/vehicles/${VEHICLE}/status`) { counter.status += 1; return Response.json(status); }
    if (url.pathname === `/v1/vehicles/${VEHICLE}/ota-details`) return Response.json({ ota_current_version: '2026.48' });
    return new Response('missing', { status: 404 });
  };
}

const SIGNED_OUT = {
  auth_state: 'needs_reauth', auth_reason_code: 'token_revoked', worker_health: 'error',
  worker_health_msg: 'Rivian refused session for owner@example.test at 123 Synthetic St',
  renewal_state: 'reauth_required', expected_renewal_at: '2027-05-01T00:00:00Z',
  last_event_at: '2026-12-20T08:00:00Z', is_online: false, telemetry_stale: true, vin: '7PDSGABA0RN000000',
};

test('connection status says plainly when the Rivian sign-in needs attention', async () => {
  const counter = { status: 0 };
  const { worker } = harness(connectionRoute(SIGNED_OUT, counter));
  const body = await (await rpc(worker, { jsonrpc: '2.0', id: 30, method: 'tools/call', params: { name: 'get_connection_status' } }, await token())).json();
  assert.equal(body.result.isError, false);
  const text = body.result.content[0].text;
  const summary = JSON.parse(text);
  assert.equal(summary.state, 'rivian_sign_in_needed');
  assert.equal(summary.rivian_signed_in, false);
  assert.equal(summary.last_data_at, '2026-12-20T08:00:00Z');
  assert.match(summary.action, /Reconnect Rivian/);
  for (const leaked of ['owner@example.test', '123 Synthetic St', '7PDSGABA0RN000000', 'token_revoked']) {
    assert.ok(!text.includes(leaked), leaked);
  }
});

test('other tools carry a sign-in notice and cache the check', async () => {
  const counter = { status: 0 };
  const { worker } = harness(connectionRoute(SIGNED_OUT, counter));
  const auth = await token();
  for (const id of [31, 32]) {
    const body = await (await rpc(worker, { jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_software_update' } }, auth)).json();
    assert.deepEqual(JSON.parse(body.result.content[0].text), { ota_current_version: '2026.48' });
    const notice = JSON.parse(body.result.content[1].text).rivian_connection;
    assert.equal(notice.state, 'rivian_sign_in_needed');
    assert.ok(!body.result.content[1].text.includes('owner@example.test'));
  }
  assert.equal(counter.status, 1);
});

test('a healthy connection adds no notice', async () => {
  const counter = { status: 0 };
  const healthy = { auth_state: 'authorized', worker_health: 'connected', renewal_state: 'healthy', telemetry_stale: false, is_online: true };
  const { worker } = harness(connectionRoute(healthy, counter));
  const body = await (await rpc(worker, { jsonrpc: '2.0', id: 33, method: 'tools/call', params: { name: 'get_software_update' } }, await token())).json();
  assert.equal(body.result.content.length, 1);
  const status = JSON.parse((await (await rpc(worker, { jsonrpc: '2.0', id: 34, method: 'tools/call', params: { name: 'get_connection_status' } }, await token())).json()).result.content[0].text);
  assert.equal(status.state, 'ok');
  assert.equal(status.action, null);
});

test('pasted secrets with spaces, line breaks or quotes still work', async () => {
  const calls = [];
  resetVehicleCache();
  const worker = createMcpWorker({
    guard: createUsageGuard(), keySetFor: () => keys,
    upstreamFetch: async request => { calls.push(request); return defaultRoute(new URL(request.url)); },
  });
  const messy = { ...env, PANDA_API_KEY: ` "${env.PANDA_API_KEY}"\n`, GATEWAY_TOKEN: `${env.GATEWAY_TOKEN}\r\n `, UPSTREAM_ORIGIN: ` ${env.UPSTREAM_ORIGIN} ` };
  const response = await worker.fetch(new Request('https://r2-mcp.synthetic.workers.dev/mcp', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': await token() },
    body: JSON.stringify({ jsonrpc: '2.0', id: 40, method: 'tools/call', params: { name: 'get_vehicle_status' } }),
  }), messy);
  assert.equal(response.status, 200);
  assert.ok(calls.length > 0);
  for (const call of calls) {
    assert.equal(call.headers.get('Authorization'), `Bearer ${env.PANDA_API_KEY}`);
    assert.equal(call.headers.get('X-Panda-Edge'), env.GATEWAY_TOKEN);
  }
});

test('an unusable setting is named in the error, never its value', async () => {
  const worker = createMcpWorker({ keySetFor: () => keys, upstreamFetch: async () => { throw new Error('unreachable'); } });
  const request = new Request('https://x.workers.dev/mcp', { method: 'POST' });
  const cases = {
    PANDA_API_KEY: 'not-a-panda-key-value-1234567890',
    GATEWAY_TOKEN: 'short+token/with=bad*chars',
    UPSTREAM_ORIGIN: 'http://insecure.example.test/path',
    ACCESS_AUDIENCE: 'aud?',
  };
  for (const [name, value] of Object.entries(cases)) {
    const response = await worker.fetch(request.clone(), { ...env, [name]: value });
    assert.equal(response.status, 503);
    const text = await response.text();
    assert.match(text, new RegExp(`${name} is missing or not in the expected format`));
    assert.ok(!text.includes(value), `${name} value leaked`);
    for (const secret of [env.PANDA_API_KEY, env.GATEWAY_TOKEN]) assert.ok(!text.includes(secret));
  }
});

test('a wrong gateway token and a refused read key get different messages', async () => {
  const auth = await token();
  const gate = harness(() => new Response('<html>403 Forbidden</html>', { status: 403, headers: { 'Content-Type': 'text/html' } }));
  const gateText = await (await rpc(gate.worker, { jsonrpc: '2.0', id: 41, method: 'tools/call', params: { name: 'get_vehicle_status' } }, auth)).text();
  assert.match(gateText, /refused the Worker's gateway token/);
  assert.doesNotMatch(gateText, /integration key/);
  const revoked = harness(() => Response.json({ error: 'unauthorized' }, { status: 401 }));
  const keyText = await (await rpc(revoked.worker, { jsonrpc: '2.0', id: 42, method: 'tools/call', params: { name: 'get_vehicle_status' } }, auth)).text();
  assert.match(keyText, /refused the integration key \(PANDA_API_KEY\)/);
  for (const text of [gateText, keyText]) {
    assert.ok(!text.includes(env.PANDA_API_KEY));
    assert.ok(!text.includes(env.GATEWAY_TOKEN));
  }
});

test('old battery or range readings from a sleeping car are not reported as a problem', async () => {
  const counter = { status: 0 };
  const parked = { auth_state: 'authorized', worker_health: 'connected', renewal_state: 'healthy', is_online: true,
    telemetry_stale: true, telemetry_stale_reason: 'battery_stale', last_event_at: '2026-12-26T21:50:00Z' };
  const { worker } = harness(connectionRoute(parked, counter));
  const auth = await token();
  const status = JSON.parse((await (await rpc(worker, { jsonrpc: '2.0', id: 50, method: 'tools/call', params: { name: 'get_connection_status' } }, auth)).json()).result.content[0].text);
  assert.equal(status.state, 'ok');
  assert.equal(status.car_data_fresh, true);
  assert.equal(status.car_asleep, true);
  assert.equal(status.stale_reason, 'battery_stale');
  const other = await (await rpc(worker, { jsonrpc: '2.0', id: 51, method: 'tools/call', params: { name: 'get_software_update' } }, auth)).json();
  assert.equal(other.result.content.length, 1);
});

test('a silent Rivian connection is still reported as data not updating', async () => {
  const counter = { status: 0 };
  const silent = { auth_state: 'authorized', worker_health: 'stale', renewal_state: 'healthy', is_online: false,
    telemetry_stale: true, telemetry_stale_reason: 'ws_silent', worker_health_msg: 'free text that must not leak' };
  const { worker } = harness(connectionRoute(silent, counter));
  const text = (await (await rpc(worker, { jsonrpc: '2.0', id: 52, method: 'tools/call', params: { name: 'get_connection_status' } }, await token())).json()).result.content[0].text;
  const status = JSON.parse(text);
  assert.equal(status.state, 'car_data_not_updating');
  assert.equal(status.car_data_fresh, false);
  assert.equal(status.stale_reason, 'ws_silent');
  assert.ok(!text.includes('free text'));
});

test('an unknown stale reason is dropped rather than passed through', async () => {
  const counter = { status: 0 };
  const odd = { auth_state: 'authorized', worker_health: 'connected', telemetry_stale: true, telemetry_stale_reason: 'near 123 Synthetic St' };
  const { worker } = harness(connectionRoute(odd, counter));
  const text = (await (await rpc(worker, { jsonrpc: '2.0', id: 53, method: 'tools/call', params: { name: 'get_connection_status' } }, await token())).json()).result.content[0].text;
  assert.equal(JSON.parse(text).stale_reason, null);
  assert.ok(!text.includes('Synthetic'));
});
