import { extract, type Env } from './providers';

const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
/** A sent timetable waits this long for the phone to pick it up. */
const INBOX_TTL_S = 7 * 24 * 3600;
const CODE = /^[A-Z2-9]{12}$/;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Best-effort fallback when no KV namespace is bound: per isolate, so it resets on cold start
// and is not shared between data centres. Bind KV for a real limit.
const memory = new Map<string, { hour: number; count: number }>();

async function allowed(env: Env, ip: string): Promise<boolean> {
  const limit = Math.max(1, Number(env.RATE_LIMIT_PER_HOUR) || 20);
  const hour = Math.floor(Date.now() / 3_600_000);
  if (env.RATE_LIMIT) {
    const key = `rl:${ip}:${hour}`;
    const count = Number(await env.RATE_LIMIT.get(key)) || 0;
    if (count >= limit) return false;
    // Read-modify-write is not atomic; concurrent requests may slightly overshoot, which is acceptable here.
    await env.RATE_LIMIT.put(key, String(count + 1), { expirationTtl: 3700 });
    return true;
  }
  const entry = memory.get(ip);
  if (!entry || entry.hour !== hour) {
    if (memory.size > 5000) memory.clear();
    memory.set(ip, { hour, count: 1 });
    return true;
  }
  entry.count++;
  return entry.count <= limit;
}

/** Link codes are stored only as SHA-256 hashes, so KV never holds a usable code. */
async function codeKey(code: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`classnow-link:${code}`));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const normaliseCode = (value: string | null) => (value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The phone's code from the `x-link-code` header, if that phone has registered it. */
async function linkedPhone(request: Request, env: Env): Promise<string | null> {
  const code = normaliseCode(request.headers.get('x-link-code'));
  if (!CODE.test(code) || !env.STORE) return null;
  const key = await codeKey(code);
  return (await env.STORE.get(`link:${key}`)) ? key : null;
}

const appAuthorised = (request: Request, env: Env) =>
  !!env.APP_TOKEN && sameSecret(request.headers.get('x-classnow-token') ?? '', env.APP_TOKEN);

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';

    // The website lives on Vercel; browsers may call only the /web routes, from allowed origins.
    const origin = request.headers.get('origin');
    const cors = corsHeaders(origin, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: cors ? 204 : 403, headers: cors ?? {} });
    const respond = (response: Response) => {
      if (!cors || !url.pathname.startsWith('/web/')) return response;
      const headers = new Headers(response.headers);
      for (const [k, v] of Object.entries(cors)) headers.set(k, v);
      return new Response(response.body, { status: response.status, headers });
    };
    return respond(await route(request, env, url, ip));
  },
} satisfies ExportedHandler<Env>;

function corsHeaders(origin: string | null, env: Env): Record<string, string> | null {
  if (!origin) return null;
  const allowed = (env.WEB_ORIGINS ?? '').split(',').map(o => o.trim()).filter(Boolean);
  const ok = allowed.includes(origin) || /^http:\/\/localhost:\d+$/.test(origin);
  return ok ? {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type, x-link-code',
    'access-control-max-age': '86400',
    vary: 'origin',
  } : null;
}

async function route(request: Request, env: Env, url: URL, ip: string): Promise<Response> {
    // Phone: register its link code once. Re-registering is harmless.
    if (url.pathname === '/link' && request.method === 'POST') {
      if (!appAuthorised(request, env)) return json(401, { error: 'unauthorized' });
      const code = normaliseCode(request.headers.get('x-link-code'));
      if (!CODE.test(code) || !env.STORE) return json(400, { error: 'invalid_code' });
      await env.STORE.put(`link:${await codeKey(code)}`, String(Date.now()));
      return json(200, { linked: true });
    }

    // Phone: collect (and clear) a timetable sent from the website.
    if (url.pathname === '/inbox' && request.method === 'POST') {
      if (!appAuthorised(request, env)) return json(401, { error: 'unauthorized' });
      const phone = await linkedPhone(request, env);
      if (!phone) return json(404, { error: 'not_linked' });
      const item = await env.STORE!.get(`inbox:${phone}`);
      if (item) await env.STORE!.delete(`inbox:${phone}`);
      return json(200, { item: item ? JSON.parse(item) : null });
    }

    // Website: check a typed code before remembering it.
    if (url.pathname === '/web/check' && request.method === 'POST') {
      if (!(await allowed(env, `check:${ip}`))) return json(429, { error: 'rate_limited' }, { 'retry-after': '3600' });
      return (await linkedPhone(request, env)) ? json(200, { linked: true }) : json(404, { error: 'not_linked' });
    }

    // Website: hand a reviewed timetable to the phone.
    if (url.pathname === '/web/send' && request.method === 'POST') {
      const phone = await linkedPhone(request, env);
      if (!phone) return json(401, { error: 'not_linked' });
      const raw = await request.text();
      if (raw.length > 256 * 1024) return json(413, { error: 'too_large' });
      let body: { provider?: unknown; model?: unknown; result?: { events?: unknown } };
      try {
        body = JSON.parse(raw);
      } catch {
        return json(400, { error: 'invalid_json' });
      }
      if (!body?.result || !Array.isArray(body.result.events)) return json(400, { error: 'invalid_timetable' });
      await env.STORE!.put(`inbox:${phone}`, JSON.stringify({ ...body, sentAt: Date.now() }), { expirationTtl: INBOX_TTL_S });
      return json(200, { sent: true });
    }

    const web = url.pathname === '/web/extract';
    if (url.pathname !== '/extract' && !web) return json(404, { error: 'not_found' });
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { allow: 'POST' });

    if (!env.APP_TOKEN) return json(500, { error: 'server_not_configured', detail: 'APP_TOKEN is not set.' });
    // The app proves itself with the shared token; the website with a registered phone's link code.
    if (web ? !(await linkedPhone(request, env)) : !appAuthorised(request, env)) return json(401, { error: 'unauthorized' });

    const declared = Number(request.headers.get('content-length') ?? 0);
    if (declared > MAX_BODY_BYTES) return json(413, { error: 'too_large', limitBytes: MAX_BODY_BYTES });

    if (!(await allowed(env, ip))) return json(429, { error: 'rate_limited' }, { 'retry-after': '3600' });

    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json(413, { error: 'too_large', limitBytes: MAX_BODY_BYTES });
    let body: { imageBase64?: unknown; mimeType?: unknown; fallbackMonday?: unknown };
    try {
      body = JSON.parse(raw);
    } catch {
      return json(400, { error: 'invalid_json' });
    }
    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.replace(/^data:[^,]*,/, '').trim() : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.toLowerCase() : 'image/jpeg';
    if (!imageBase64 || !/^[A-Za-z0-9+/=\s]+$/.test(imageBase64)) return json(400, { error: 'invalid_image' });
    if (!MIME_TYPES.has(mimeType)) return json(400, { error: 'unsupported_mime_type', allowed: [...MIME_TYPES] });
    const fallbackMonday = typeof body.fallbackMonday === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.fallbackMonday) ? body.fallbackMonday : null;

    const { success, failures } = await extract(env, { imageBase64, mimeType, fallbackMonday });
    // `skipped` lists providers tried before the one that answered, so slow or failing models show up.
    if (success) return json(200, { ...success, skipped: failures });
    const configured = failures.some(failure => failure.reason !== 'not configured');
    return json(configured ? 502 : 503, {
      error: configured ? 'all_providers_failed' : 'no_provider_configured',
      failures,
    });
  }
