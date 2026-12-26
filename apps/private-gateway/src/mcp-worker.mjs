// Read-only MCP server for one vehicle, deployed as its own Worker beside the private gateway.
//
// Trust boundary:
// - Cloudflare Access (Managed OAuth) authenticates the MCP client; this Worker re-verifies the
//   RS256 Access assertion, its audience and an explicit email allowlist on every request.
// - Upstream calls use a read-only, single-vehicle Panda integration key (PANDA_API_KEY) and the
//   origin gateway token (GATEWAY_TOKEN). Both are Worker secrets set by the owner; neither is ever
//   logged, echoed in a response or forwarded anywhere but the configured upstream origin.
// - Only GET requests to a fixed allowlist of vehicle read paths are possible, and every reply is
//   rebuilt from an explicit per-tool field allowlist. The owner chose to include location: the
//   car's current position, trip start and end places, and charging locations. The VIN, vehicle
//   name, lock, closure and alarm state, speed, heading and record IDs never leave the Worker.
//   There are no commands.
// - Usage guards keep it far below the Workers Free plan (100,000 requests/day, 10 ms CPU,
//   50 subrequests): Access rejects unauthenticated traffic before the Worker runs, each isolate
//   refuses more than CALLS_PER_MINUTE tool calls a minute and CALLS_PER_DAY a UTC day, and every
//   tool call makes at most three upstream GETs (vehicle id and connection check are cached). It uses no KV, Durable Objects, D1, R2, Queues,
//   cron triggers, AI or other bindings that could incur charges.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { readBoundedBytes, BodyLimitError } from './bounded-body.mjs';

const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'r-the-drive-vehicle', version: '0.2.0' };
const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_UPSTREAM_BYTES = 256 * 1024;
export const CALLS_PER_MINUTE = 10;
export const CALLS_PER_DAY = 300;
const MAX_LIST_ITEMS = 120;
// Defense in depth for nested JSON the allowlist keeps whole (schedule occurrence/comfort blocks).
const SENSITIVE_KEY = /(^id$|_id$|lat|lng|lon|geo|coord|locat|address|place|city|road|street|postal|zip|name|vin|home|lock|alarm|guard|closure|door|window|frunk|gate|tonneau|side_bin|tag|heading|speed|altitude|track|wallbox|serial|email|user)/i;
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

// Thrown when a setting is missing or malformed. It carries only the setting's name, which is safe
// to show to the signed-in owner; values, lengths and prefixes are never included.
export class ConfigurationError extends Error {
  constructor(setting) { super(`${setting} is missing or not in the expected format`); this.setting = setting; }
}

// Pasted secrets often pick up spaces, line breaks or surrounding quotes. Valid values contain none
// of these, so they are removed before the format check.
export function cleanSecret(value) {
  if (typeof value !== 'string') return '';
  let text = value.replace(/\s+/g, '');
  while (text.length >= 2 && /^(["'`]).*\1$/s.test(text)) text = text.slice(1, -1);
  return text;
}

function setting(name, check) {
  try { return check(); } catch { throw new ConfigurationError(name); }
}

export function configuration(env) {
  const upstreamOrigin = setting('UPSTREAM_ORIGIN', () => httpsOrigin(cleanSecret(env.UPSTREAM_ORIGIN)));
  const issuer = setting('ACCESS_ISSUER', () => {
    const value = httpsOrigin(cleanSecret(env.ACCESS_ISSUER));
    if (!new URL(value).hostname.endsWith('.cloudflareaccess.com')) throw new Error('Invalid issuer');
    return value;
  });
  const audience = cleanSecret(env.ACCESS_AUDIENCE);
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(audience)) throw new ConfigurationError('ACCESS_AUDIENCE');
  const gatewayToken = cleanSecret(env.GATEWAY_TOKEN);
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(gatewayToken)) throw new ConfigurationError('GATEWAY_TOKEN');
  const apiKey = cleanSecret(env.PANDA_API_KEY);
  if (!/^panda_[A-Za-z0-9_-]{16,256}$/.test(apiKey)) throw new ConfigurationError('PANDA_API_KEY');
  const emails = (env.ALLOWED_EMAILS ?? '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
  if (!emails.length || emails.some(e => !/^[^@\s*]+@[^@\s*]+\.[^@\s*]+$/.test(e))) {
    throw new ConfigurationError('ALLOWED_EMAILS');
  }
  return { upstreamOrigin, issuer, audience, gatewayToken, apiKey, emails };
}

async function admitted(request, config, env, keySetFor) {
  const assertion = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!assertion || assertion.length > 16_384) return false;
  try {
    const { payload } = await jwtVerify(assertion, keySetFor(config.issuer), {
      issuer: config.issuer, audience: config.audience, algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat', 'email'], clockTolerance: 5, maxTokenAge: ACCESS_MAX_AGE_SECONDS,
    });
    return typeof payload.email === 'string' && config.emails.includes(payload.email.toLowerCase());
  } catch { return false; }
}

const DAYS = { type: 'integer', minimum: 1, maximum: 90, description: 'How many days back to look (1-90). Default 14.' };
const LIMIT = { type: 'integer', minimum: 1, maximum: 25, description: 'Maximum items to return (1-25). Default 10.' };
const NONE = { type: 'object', properties: {}, additionalProperties: false };

const TIRES = ['tire_fl_psi', 'tire_fr_psi', 'tire_rl_psi', 'tire_rr_psi', 'tire_min_psi',
  'tire_fl_status', 'tire_fr_status', 'tire_rl_status', 'tire_rr_status'];

// Every tool maps to exactly one GET on the vehicle's read-only surface, and its reply is rebuilt
// from `fields` only. A string array keeps those scalar keys; an object maps a key to a nested spec;
// `{ list: spec }` keeps at most MAX_LIST_ITEMS entries; `{ page: spec }` reads `data` from a page.
export const TOOLS = {
  get_connection_status: {
    description: 'Whether R the Drive is still signed in to Rivian and receiving fresh data from the car, when the Rivian sign-in is due for renewal, and what to do if it needs attention. Check this first if other tools return stale data.',
    inputSchema: NONE, path: v => `/v1/vehicles/${v}/status`,
    summarize: rivianConnection,
  },
  get_vehicle_status: {
    description: 'Current state of the car: battery level, estimated range, charge limit, odometer, charging and plug state, tire pressures, warning states and where the car is (latitude, longitude, location_ts). Each reading has a _ts time; the odometer only changes after a drive. tire_pressure_status "invalid_sensor" means Rivian marks the tire readings as not valid, so treat the psi values as unverified.',
    inputSchema: NONE, path: v => `/v1/vehicles/${v}/status`,
    fields: ['is_online', 'last_updated', 'battery_level', 'battery_level_ts', 'range_miles', 'range_miles_ts',
      'battery_capacity_kwh', 'battery_limit', 'power_state', 'charger_state', 'charger_status',
      'time_to_end_of_charge_min', 'charge_port_open', 'charger_derate_active', 'odometer_miles',
      'odometer_miles_ts', 'outside_temp_c', ...TIRES, 'tire_pressure_status', 'twelve_volt_health',
      'hv_thermal_event', 'ota_current_version', 'ota_available_version', 'ota_status',
      'software_update_status', 'wiper_fluid_low', 'brake_fluid_low', 'service_mode', 'telemetry_stale',
      'latitude', 'longitude', 'location_ts'],
  },
  get_live_charging_session: {
    description: 'The charging session in progress, if any: power, rate, energy added, time remaining and price.',
    inputSchema: NONE, path: v => `/v1/vehicles/${v}/live-session`,
    fields: ['soc_pct', 'power_kw', 'energy_kwh', 'range_added_km', 'time_remaining_min', 'charger_type',
      'ts', 'charge_rate_kph', 'time_elapsed_seconds', 'price', 'currency', 'is_free_session',
      'vehicle_charger_state', 'started_at'],
  },
  get_charging_schedule: {
    description: 'The car\'s scheduled charging window: days, start time, duration and amperage.',
    inputSchema: NONE, path: v => `/v1/vehicles/${v}/charging-schedule`,
    fields: ['enabled', 'start_time_minutes', 'duration_minutes', 'amperage', 'week_days', 'rivian_updated_at'],
  },
  get_departure_schedules: {
    description: 'Departure schedules (ready-by times and cabin preconditioning) set on the car.',
    inputSchema: NONE, path: v => `/v1/vehicles/${v}/departure-schedules`,
    fields: { list: { enabled: true, occurrence: 'nested', comfort_settings: 'nested', updated_at: true } },
  },
  get_vehicle_health: {
    description: 'Vehicle health: 12V battery, thermal events, tire pressures, software history and cold-weather range impact.',
    inputSchema: NONE, path: v => `/v1/vehicles/${v}/health`,
    fields: {
      generated_at: true,
      latest: ['ts', 'twelve_volt_health', 'hv_thermal_event', 'ota_current_version', 'ota_available_version', 'ota_status', 'ota_current_status', 'is_online'],
      tires: ['ts', ...TIRES],
      current_software_version: true,
      software_history: { list: ['version', 'installed_at', 'observed_until'] },
      thermal_events_30d: true,
      extended_telemetry: {
        efficiency: ['source_at', 'reference_wh_per_km', 'learned_wh_per_km'],
        cold_weather: ['source_at', 'available_soc_pct', 'cold_limited_soc_pct', 'cold_range_impact_km'],
      },
    },
  },
  get_software_update: {
    description: 'Installed software version and any available over-the-air update.',
    inputSchema: NONE, path: v => `/v1/vehicles/${v}/ota-details`,
    fields: ['ota_current_version', 'ota_available_version'],
  },
  get_mileage: {
    description: 'Odometer, range and battery capacity over recent days, for service-interval planning.',
    inputSchema: { type: 'object', properties: { days: DAYS }, additionalProperties: false },
    path: (v, a) => `/v1/battery/mileage?${range(v, a)}`,
    fields: { list: ['ts', 'odometer_mi', 'usable_kwh', 'range_mi', 'projected_max_range_mi', 'degradation_pct'] },
  },
  get_recent_charging_sessions: {
    description: 'Recent charging sessions: when and where (location name, coordinates, whether at home), energy added, start and end charge, charger type, network and cost.',
    inputSchema: { type: 'object', properties: { days: DAYS, limit: LIMIT }, additionalProperties: false },
    path: (v, a) => `/v1/charging?${range(v, a, true)}`,
    fields: { page: ['started_at', 'ended_at', 'session_day_local', 'charger_type', 'kwh_added', 'soc_start',
      'soc_end', 'max_charge_rate_kw', 'duration_minutes', 'cost_usd', 'currency_code', 'is_free_session',
      'is_rivian_network', 'is_public', 'network_vendor', 'range_added_km',
      'location_name', 'location_lat', 'location_lng', 'is_home'] },
  },
  get_recent_trips: {
    description: 'Recent drives: when, where from and to (place, address and coordinates), distance, duration, energy efficiency and charge used. Routes are not included.',
    inputSchema: { type: 'object', properties: { days: DAYS, limit: LIMIT }, additionalProperties: false },
    path: (v, a) => `/v1/trips?${range(v, a, true)}`,
    fields: { page: ['started_at', 'ended_at', 'duration_seconds', 'distance_miles', 'efficiency_wh_per_mile',
      'soc_start', 'soc_end', 'start_odometer_mi', 'end_odometer_mi', 'elevation_gain_m', 'elevation_loss_m',
      'drive_mode', 'outside_temp_c', 'start_place', 'end_place', 'start_address', 'end_address',
      'start_lat', 'start_lng', 'end_lat', 'end_lng'] },
  },
};

const SIGN_IN_AGAIN = 'Sign in to Rivian again in R the Drive: Settings, Rivian, Reconnect Rivian.';
const RIVIAN_SIGNED_OUT = new Set(['needs_reauth', 'expired']);
const UNHEALTHY_FEED = new Set(['error', 'stale', 'degraded']);
// Reasons the app gives for telemetry_stale. A silent socket or a charge that stopped reporting
// means data has stopped; old battery or range readings are normal while the car sleeps.
const STALE_REASONS = new Set(['ws_silent', 'battery_stale', 'range_stale', 'charging_stale']);
const FEED_STOPPED = new Set(['ws_silent', 'charging_stale']);
const shortCode = value => (typeof value === 'string' && value.length <= 40 ? value : null);

// Reduces the vehicle status to the Rivian connection state. Only fixed codes and timestamps are
// kept; free-text messages from the collector are dropped.
export function rivianConnection(status) {
  const s = status && typeof status === 'object' ? status : {};
  const auth = shortCode(s.auth_state);
  const renewal = shortCode(s.renewal_state);
  const feed = shortCode(s.worker_health);
  const signedOut = RIVIAN_SIGNED_OUT.has(auth) || renewal === 'reauth_required';
  const renewalNear = renewal === 'renewal_due' || renewal === 'renewal_soon';
  const reason = STALE_REASONS.has(s.telemetry_stale_reason) ? s.telemetry_stale_reason : null;
  const unhealthy = UNHEALTHY_FEED.has(feed) || (s.telemetry_stale === true && (reason === null || FEED_STOPPED.has(reason)));
  const asleep = !unhealthy && (reason === 'battery_stale' || reason === 'range_stale');
  const state = signedOut ? 'rivian_sign_in_needed' : renewalNear ? 'rivian_sign_in_renewal_near'
    : unhealthy ? 'car_data_not_updating' : 'ok';
  const action = {
    rivian_sign_in_needed: `R the Drive is signed out of Rivian, so car data is not updating. ${SIGN_IN_AGAIN}`,
    rivian_sign_in_renewal_near: `The Rivian sign-in should be renewed by ${shortCode(s.expected_renewal_at) ?? 'soon'}. ${SIGN_IN_AGAIN}`,
    car_data_not_updating: 'R the Drive is signed in to Rivian but is not receiving fresh data from the car. It may be out of signal; if it lasts, open Health in R the Drive.',
    ok: null,
  }[state];
  return {
    state,
    rivian_signed_in: !signedOut,
    car_data_fresh: !unhealthy,
    car_asleep: asleep,
    stale_reason: reason,
    car_online: s.is_online === true,
    last_data_at: shortCode(s.last_event_at) ?? shortCode(s.last_updated),
    rivian_sign_in_renew_by: shortCode(s.expected_renewal_at),
    action,
  };
}

function scalar(value) {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}

function scrubNested(value, depth = 0) {
  if (depth > 4) return null;
  if (scalar(value)) return value;
  if (Array.isArray(value)) return value.slice(0, 20).map(item => scrubNested(item, depth + 1));
  if (typeof value !== 'object') return null;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (!SENSITIVE_KEY.test(key)) out[key] = scrubNested(item, depth + 1);
  }
  return out;
}

// Rebuild `value` from `spec`; anything the spec doesn't name is dropped.
export function project(spec, value) {
  if (value === null || value === undefined) return null;
  if (spec === true) return scalar(value) || (Array.isArray(value) && value.every(scalar)) ? value : null;
  if (spec === 'nested') return scrubNested(value);
  if (Array.isArray(spec)) {
    if (typeof value !== 'object' || Array.isArray(value)) return null;
    const out = {};
    for (const key of spec) if (Object.hasOwn(value, key)) out[key] = project(true, value[key]);
    return out;
  }
  if (Object.hasOwn(spec, 'list')) {
    return Array.isArray(value) ? value.slice(-MAX_LIST_ITEMS).map(item => project(spec.list, item)) : null;
  }
  if (Object.hasOwn(spec, 'page')) {
    const rows = Array.isArray(value?.data) ? value.data : Array.isArray(value) ? value : [];
    return { total: Number.isInteger(value?.total) ? value.total : rows.length,
      items: rows.slice(0, MAX_LIST_ITEMS).map(item => project(spec.page, item)) };
  }
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const [key, child] of Object.entries(spec)) {
    if (Object.hasOwn(value, key)) out[key] = project(child, value[key]);
  }
  return out;
}

// Per-isolate usage guard. Isolates are reused, so for one person's traffic this bounds the
// Worker well under the Free plan; Access stops everyone else before the Worker is invoked.
export function createUsageGuard(now = () => Date.now()) {
  let minute = -1; let minuteCount = 0;
  let day = ''; let dayCount = 0;
  return {
    take() {
      const t = now();
      const m = Math.floor(t / 60_000);
      const d = new Date(t).toISOString().slice(0, 10);
      if (m !== minute) { minute = m; minuteCount = 0; }
      if (d !== day) { day = d; dayCount = 0; }
      if (minuteCount >= CALLS_PER_MINUTE || dayCount >= CALLS_PER_DAY) return false;
      minuteCount += 1; dayCount += 1;
      return true;
    },
  };
}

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
  constructor(status, fromApp = false) { super(`upstream status ${status}`); this.status = status; this.fromApp = fromApp; }
}

async function upstreamGet(path, config, env, upstreamFetch) {
  const url = new URL(path, config.upstreamOrigin);
  if (url.origin !== config.upstreamOrigin) throw new UpstreamError(0);
  const response = await upstreamFetch(new Request(url, {
    method: 'GET',
    redirect: 'manual',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
      'X-Panda-Edge': config.gatewayToken,
    },
  }), { cf: { cacheEverything: false, cacheTtl: 0 } });
  if (response.status === 204) return null;
  if (response.status !== 200) {
    // The app answers in JSON; the origin gate in front of it refuses a wrong gateway token with a
    // bare 403 that is not JSON. That tells the two refusals apart.
    const fromApp = (response.headers.get('Content-Type') ?? '').toLowerCase().includes('application/json');
    try { await response.body?.cancel(); } catch { /* ignore */ }
    throw new UpstreamError(response.status, fromApp);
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
    if (error.status === 403 && !error.fromApp) {
      return 'The R the Drive app refused the Worker\'s gateway token. Set GATEWAY_TOKEN to the same value as PANDA_GATEWAY_TOKEN on the app\'s service.';
    }
    if (error.status === 401 || error.status === 403) {
      return 'The vehicle service refused the integration key (PANDA_API_KEY). It may have expired or been revoked; create a new read key in R the Drive, Settings, API access, and update the Worker secret.';
    }
    if (error.status === 404) return 'The vehicle service has no data for this request yet.';
    return 'The vehicle service is unavailable right now.';
  }
  return 'The vehicle service is unavailable right now.';
}

function rpcResult(id, result) { return { jsonrpc: '2.0', id, result }; }
function rpcError(id, code, message) { return { jsonrpc: '2.0', id: id ?? null, error: { code, message } }; }

let cachedVehicle = null;

async function vehicleId(config, env, upstreamFetch) {
  if (cachedVehicle && cachedVehicle.key === config.apiKey && Date.now() - cachedVehicle.at < 3_600_000) {
    return cachedVehicle.id;
  }
  const id = vehicleIdFrom(await upstreamGet('/v1/vehicles', config, env, upstreamFetch));
  cachedVehicle = { key: config.apiKey, id, at: Date.now() };
  return id;
}

let cachedConnection = null;

// Adds a short notice to any tool's reply when the Rivian sign-in needs attention, so stale data
// is never presented as current. Cached for five minutes to keep upstream calls low.
async function connectionNotice(id, tool, data, config, env, upstreamFetch) {
  try {
    let summary;
    if (tool === TOOLS.get_vehicle_status && data) {
      summary = rivianConnection(data);
    } else if (cachedConnection && cachedConnection.key === config.apiKey && Date.now() - cachedConnection.at < 300_000) {
      summary = cachedConnection.summary;
    } else {
      summary = rivianConnection(await upstreamGet(TOOLS.get_connection_status.path(id), config, env, upstreamFetch));
    }
    cachedConnection = { key: config.apiKey, summary, at: Date.now() };
    return summary.state === 'ok' ? null : { state: summary.state, last_data_at: summary.last_data_at, action: summary.action };
  } catch { return null; }
}

export function resetVehicleCache() { cachedVehicle = null; cachedConnection = null; }

async function callTool(params, config, env, upstreamFetch, guard) {
  const tool = Object.hasOwn(TOOLS, params?.name ?? '') ? TOOLS[params.name] : null;
  if (!tool) return { error: [-32602, 'Unknown tool'] };
  const args = validArguments(tool, params.arguments);
  if (!args) return { error: [-32602, 'Invalid arguments'] };
  if (!guard.take()) {
    return { result: { content: [{ type: 'text', text: 'Usage limit reached for now. Try again later.' }], isError: true } };
  }
  try {
    const id = await vehicleId(config, env, upstreamFetch);
    const data = await upstreamGet(tool.path(id, args), config, env, upstreamFetch);
    if (tool.summarize) {
      const summary = tool.summarize(data);
      cachedConnection = { key: config.apiKey, summary, at: Date.now() };
      return { result: { content: [{ type: 'text', text: JSON.stringify(summary) }], isError: false } };
    }
    const reply = data === null ? JSON.stringify({ available: false }) : JSON.stringify(project(tool.fields, data));
    const content = [{ type: 'text', text: reply }];
    const notice = await connectionNotice(id, tool, data, config, env, upstreamFetch);
    if (notice) content.push({ type: 'text', text: JSON.stringify({ rivian_connection: notice }) });
    return { result: { content, isError: false } };
  } catch (error) {
    return { result: { content: [{ type: 'text', text: upstreamMessage(error) }], isError: true } };
  }
}

async function handleMessage(message, config, env, upstreamFetch, guard) {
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
      const outcome = await callTool(message.params, config, env, upstreamFetch, guard);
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

export function createMcpWorker({ upstreamFetch = fetch, keySetFor = accessKeys, guard = createUsageGuard() } = {}) {
  async function fetchRequest(request, env) {
    let config;
    try { config = configuration(env); } catch (error) {
      const detail = error instanceof ConfigurationError ? ` ${error.message}.` : '';
      return plain(503, `Vehicle MCP is not configured.${detail}`);
    }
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
    const reply = await handleMessage(message, config, env, upstreamFetch, guard);
    if (reply === null) return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
    return Response.json(reply, { headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  return { fetch: fetchRequest };
}

export default createMcpWorker();
