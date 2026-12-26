// Read-only MCP server for one vehicle, deployed as its own Worker beside the private gateway.
//
// Trust boundary:
// - Cloudflare Access (Managed OAuth) authenticates the MCP client; this Worker re-verifies the
//   RS256 Access assertion, its audience and an explicit email allowlist on every request.
// - Upstream calls use a read-only, single-vehicle Panda integration key (PANDA_API_KEY) and the
//   origin gateway token (GATEWAY_TOKEN). Both are Worker secrets set by the owner; neither is ever
//   logged, echoed in a response or forwarded anywhere but the configured upstream origin.
// - Only GET requests to a fixed allowlist of vehicle read paths are possible. There are no
//   commands, writes, locations, raw telemetry or images.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { readBoundedBytes, BodyLimitError } from './bounded-body.mjs';

const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'r-the-drive-vehicle', version: '0.1.0' };
const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_UPSTREAM_BYTES = 512 * 1024;
const ACCESS_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const keySets = new Map();

function accessKeys(issuer) {
  const existing = keySets.get(issuer);
  if (existing) return existing;
  const resolver = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer), {
    timeoutDuration: 3000, cacheMaxAge: 600_000, cooldownDuration: 30_000,
  });
  keySets.set(issuer, resolver);
  return resolver;
}

function httpsOrigin(value) {
  const url = new URL(value);
  const extras = [url.username, url.password, url.port, url.search, url.hash];
  if (url.protocol !== 'https:' || url.pathname !== '/' || extras.some(Boolean)) {
    throw new Error('Invalid origin configuration');
  }
  return url.origin;
}

export function configuration(env) {
  const upstreamOrigin = httpsOrigin(env.UPSTREAM_ORIGIN);
  const issuer = httpsOrigin(env.ACCESS_ISSUER);
  if (!new URL(issuer).hostname.endsWith('.cloudflareaccess.com')) throw new Error('Invalid issuer');
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(env.ACCESS_AUDIENCE ?? '')) throw new Error('Invalid audience');
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(env.GATEWAY_TOKEN ?? '')) throw new Error('Missing gateway token');
  if (!/^panda_[A-Za-z0-9_-]{16,256}$/.test(env.PANDA_API_KEY ?? '')) throw new Error('Missing integration key');
  const emails = (env.ALLOWED_EMAILS ?? '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
  if (!emails.length || emails.some(e => !/^[^@\s*]+@[^@\s*]+\.[^@\s*]+$/.test(e))) {
    throw new Error('Explicit email allowlist required');
  }
  return { upstreamOrigin, issuer, emails };
}

async function admitted(request, config, env, keySetFor) {
  const assertion = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!assertion || assertion.length > 16_384) return false;
  try {
    const { payload } = await jwtVerify(assertion, keySetFor(config.issuer), {
      issuer: config.issuer, audience: env.ACCESS_AUDIENCE, algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat', 'email'], clockTolerance: 5, maxTokenAge: ACCESS_MAX_AGE_SECONDS,
    });
    return typeof payload.email === 'string' && config.emails.includes(payload.email.toLowerCase());
  } catch { return false; }
}

const DAYS = { type: 'integer', minimum: 1, maximum: 90, description: 'How many days back to look (1-90). Default 14.' };
const LIMIT = { type: 'integer', minimum: 1, maximum: 25, description: 'Maximum items to return (1-25). Default 10.' };
const NONE = { type: 'object', properties: {}, additionalProperties: false };

// Every tool maps to exactly one GET on the vehicle's read-only surface.
export const TOOLS = {
  get_vehicle_status: {
    description: 'Current state of the car: battery level, estimated range, odometer, charging and plug state, gear and climate where reported.',
    inputSchema: NONE, path: v => `/v1/vehicles/${v}/status`,
  },
  get_live_charging_session: {
    description: 'The charging session in progress, if any: power, rate, energy added, time remaining and charge target.',
    inputSchema: NONE, path: v => `/v1/vehicles/${v}/live-session`,
  },
  get_charging_schedule: {
    description: 'The car\'s scheduled charging windows and charge limit as set in the Rivian app.',
    inputSchema: NONE, path: v => `/v1/vehicles/${v}/charging-schedule`,
  },
  get_departure_schedules: {
    description: 'Departure schedules (preconditioning and ready-by times) set on the car.',
    inputSchema: NONE, path: v => `/v1/vehicles/${v}/departure-schedules`,
  },
  get_vehicle_health: {
    description: 'Vehicle health signals: tire pressures, 12V battery, service and warning states where reported.',
    inputSchema: NONE, path: v => `/v1/vehicles/${v}/health`,
  },
  get_software_update: {
    description: 'Installed software version and any available or pending over-the-air update.',
    inputSchema: NONE, path: v => `/v1/vehicles/${v}/ota-details`,
  },
  get_mileage: {
    description: 'Odometer and distance driven over recent days, for service-interval planning.',
    inputSchema: { type: 'object', properties: { days: DAYS }, additionalProperties: false },
    path: (v, a) => `/v1/battery/mileage?${range(v, a)}`,
  },
  get_recent_charging_sessions: {
    description: 'Recent completed charging sessions with energy added, start and end charge, and cost where known.',
    inputSchema: { type: 'object', properties: { days: DAYS, limit: LIMIT }, additionalProperties: false },
    path: (v, a) => `/v1/charging?${range(v, a, true)}`,
  },
  get_recent_trips: {
    description: 'Recent drives with distance, duration, energy used and efficiency (no GPS tracks).',
    inputSchema: { type: 'object', properties: { days: DAYS, limit: LIMIT }, additionalProperties: false },
    path: (v, a) => `/v1/trips?${range(v, a, true)}`,
  },
};

function bounded(value, min, max, fallback) {
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

function range(vehicleId, args = {}, withLimit = false) {
  const days = bounded(args.days, 1, 90, 14);
  const query = new URLSearchParams({
    vehicle_id: vehicleId,
    from: new Date(Date.now() - days * 86_400_000).toISOString(),
    to: new Date().toISOString(),
  });
  if (withLimit) query.set('limit', String(bounded(args.limit, 1, 25, 10)));
  return query.toString();
}

function validArguments(tool, args) {
  if (args === undefined || args === null) return {};
  if (typeof args !== 'object' || Array.isArray(args)) return null;
  const allowed = Object.keys(tool.inputSchema.properties ?? {});
  for (const [key, value] of Object.entries(args)) {
    if (!allowed.includes(key)) return null;
    const max = key === 'days' ? 90 : 25;
    if (!Number.isInteger(value) || value < 1 || value > max) return null;
  }
  return args;
}

class UpstreamError extends Error {
  constructor(status) { super(`upstream status ${status}`); this.status = status; }
}

async function upstreamGet(path, config, env, upstreamFetch) {
  const url = new URL(path, config.upstreamOrigin);
  if (url.origin !== config.upstreamOrigin) throw new UpstreamError(0);
  const response = await upstreamFetch(new Request(url, {
    method: 'GET',
    redirect: 'manual',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${env.PANDA_API_KEY}`,
      'X-Panda-Edge': env.GATEWAY_TOKEN,
    },
  }), { cf: { cacheEverything: false, cacheTtl: 0 } });
  if (response.status === 204) return null;
  if (response.status !== 200) {
    try { await response.body?.cancel(); } catch { /* ignore */ }
    throw new UpstreamError(response.status);
  }
  const bytes = await readBoundedBytes(response.body, MAX_UPSTREAM_BYTES);
  return JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array()));
}

function vehicleIdFrom(list) {
  const items = Array.isArray(list) ? list : (list?.vehicles ?? list?.data ?? []);
  const id = Array.isArray(items) ? items.find(v => typeof v?.id === 'string' && UUID.test(v.id))?.id : undefined;
  if (!id) throw new UpstreamError(404);
  return id;
}

function upstreamMessage(error) {
  if (error instanceof BodyLimitError) return 'The vehicle service returned more data than this tool allows.';
  if (error instanceof UpstreamError) {
    if (error.status === 401 || error.status === 403) {
      return 'The vehicle service refused the integration key. It may have expired or been revoked; create a new read key in R the Drive and update the Worker secret.';
    }
    if (error.status === 404) return 'The vehicle service has no data for this request yet.';
    return 'The vehicle service is unavailable right now.';
  }
  return 'The vehicle service is unavailable right now.';
}

function rpcResult(id, result) { return { jsonrpc: '2.0', id, result }; }
function rpcError(id, code, message) { return { jsonrpc: '2.0', id: id ?? null, error: { code, message } }; }

async function callTool(params, config, env, upstreamFetch) {
  const tool = Object.hasOwn(TOOLS, params?.name ?? '') ? TOOLS[params.name] : null;
  if (!tool) return { error: [-32602, 'Unknown tool'] };
  const args = validArguments(tool, params.arguments);
  if (!args) return { error: [-32602, 'Invalid arguments'] };
  try {
    const vehicleId = vehicleIdFrom(await upstreamGet('/v1/vehicles', config, env, upstreamFetch));
    const data = await upstreamGet(tool.path(vehicleId, args), config, env, upstreamFetch);
    const text = data === null ? JSON.stringify({ available: false }) : JSON.stringify(data);
    return { result: { content: [{ type: 'text', text }], isError: false } };
  } catch (error) {
    return { result: { content: [{ type: 'text', text: upstreamMessage(error) }], isError: true } };
  }
}

async function handleMessage(message, config, env, upstreamFetch) {
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return rpcError(message?.id, -32600, 'Invalid request');
  }
  const isNotification = !Object.hasOwn(message, 'id');
  switch (message.method) {
    case 'initialize': {
      const requested = message.params?.protocolVersion;
      const protocolVersion = PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0];
      return rpcResult(message.id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: 'Read-only data for one Rivian vehicle from R the Drive. No commands are available.',
      });
    }
    case 'ping':
      return isNotification ? null : rpcResult(message.id, {});
    case 'tools/list':
      return rpcResult(message.id, {
        tools: Object.entries(TOOLS).map(([name, t]) => ({
          name, description: t.description, inputSchema: t.inputSchema,
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        })),
      });
    case 'tools/call': {
      const outcome = await callTool(message.params, config, env, upstreamFetch);
      return outcome.error ? rpcError(message.id, ...outcome.error) : rpcResult(message.id, outcome.result);
    }
    default:
      if (isNotification) return null;
      return rpcError(message.id, -32601, 'Method not found');
  }
}

function plain(status, text, extra = {}) {
  return new Response(text, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...extra,
    },
  });
}

export function createMcpWorker({ upstreamFetch = fetch, keySetFor = accessKeys } = {}) {
  async function fetchRequest(request, env) {
    let config;
    try { config = configuration(env); } catch { return plain(503, 'Vehicle MCP is not configured.'); }
    const url = new URL(request.url);
    if (url.pathname !== '/mcp') return plain(404, 'Not found.');
    if (!await admitted(request, config, env, keySetFor)) return plain(403, 'Access denied.');
    if (request.method === 'GET' || request.method === 'DELETE') return plain(405, 'Method not allowed.', { Allow: 'POST' });
    if (request.method !== 'POST') return plain(405, 'Method not allowed.', { Allow: 'POST' });
    if (!(request.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/json')) {
      return plain(415, 'Expected application/json.');
    }
    let message;
    try {
      const bytes = await readBoundedBytes(request.body, MAX_REQUEST_BYTES);
      message = JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array()));
    } catch {
      return Response.json(rpcError(null, -32700, 'Parse error'), { status: 400, headers: { 'Cache-Control': 'no-store' } });
    }
    if (Array.isArray(message)) {
      return Response.json(rpcError(null, -32600, 'Batching is not supported'), { status: 400, headers: { 'Cache-Control': 'no-store' } });
    }
    const reply = await handleMessage(message, config, env, upstreamFetch);
    if (reply === null) return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
    return Response.json(reply, { headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  return { fetch: fetchRequest };
}

export default createMcpWorker();
