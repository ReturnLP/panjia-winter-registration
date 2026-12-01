import {
  GRADE_NAMES,
  PROJECTS,
  distanceFor,
  getPublicCatalog
} from '../src/catalog.mjs';
import {
  D1RegistrationDatabase,
  ValidationError
} from './d1.mjs';

const SESSION_COOKIE = 'pj_admin_session';
const SESSION_DURATION_MS = 12 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 256 * 1024;
const loginBuckets = new Map();
const registrationBuckets = new Map();

function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function sha256(value) {
  return new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)))
  );
}

async function sha256Hex(value) {
  return [...await sha256(value)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function secureEqual(left, right) {
  const [leftHash, rightHash] = await Promise.all([sha256(left), sha256(right)]);
  let difference = 0;
  for (let index = 0; index < leftHash.length; index += 1) {
    difference |= leftHash[index] ^ rightHash[index];
  }
  return difference === 0;
}

function parseCookies(header = '') {
  const cookies = {};
  for (const part of String(header).split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

function securityHeaders() {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Content-Security-Policy':
      "default-src 'self'; base-uri 'self'; connect-src 'self'; form-action 'self'; " +
      "frame-ancestors 'none'; img-src 'self' data:; object-src 'none'; " +
      "script-src 'self'; style-src 'self'"
  };
}

function jsonResponse(status, payload, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...securityHeaders(),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

function textResponse(status, body, contentType, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      ...securityHeaders(),
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

function methodNotAllowed(methods) {
  return jsonResponse(405, {
    error: '请求方式不正确',
    code: 'METHOD_NOT_ALLOWED'
  }, { Allow: methods.join(', ') });
}

async function readJson(request) {
  if (!String(request.headers.get('content-type') || '').startsWith('application/json')) {
    throw new ValidationError('请求格式不正确', 'UNSUPPORTED_MEDIA_TYPE', 415);
  }
  const declaredLength = Number(request.headers.get('content-length') || 0);
  if (declaredLength > MAX_BODY_BYTES) {
    throw new ValidationError('提交内容过大', 'BODY_TOO_LARGE', 413);
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    throw new ValidationError('提交内容过大', 'BODY_TOO_LARGE', 413);
  }
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ValidationError('提交内容不是有效的 JSON', 'INVALID_JSON', 400);
  }
}

function checkSameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return;
  try {
    if (new URL(origin).host !== new URL(request.url).host) {
      throw new ValidationError('请求来源不正确', 'BAD_ORIGIN', 403);
    }
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError('请求来源不正确', 'BAD_ORIGIN', 403);
  }
}

function rateLimited(buckets, key, limit, windowMs) {
  const now = Date.now();
  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  existing.count += 1;
  return existing.count > limit;
}

function clientIp(request) {
  return request.headers.get('cf-connecting-ip') || 'unknown';
}

function sessionCookie(token, secure) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DURATION_MS / 1000}${secure ? '; Secure' : ''}`;
}

function expiredSessionCookie(secure) {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;
}

function adminToken(request) {
  return parseCookies(request.headers.get('cookie') || '')[SESSION_COOKIE] || '';
}

async function isAuthenticated(request, database) {
  const token = adminToken(request);
  return Boolean(token) && await database.hasSession(await sha256Hex(token));
}

function csvCell(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

function formatCsv(entries) {
  const fields = ['项目', '年级', '班级', '姓名', '性别', '角色/组次', '距离/备注', '报名时间'];
  const lines = [fields.map(csvCell).join(',')];
  const formatter = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    dateStyle: 'short',
    timeStyle: 'medium'
  });
  for (const entry of entries) {
    const extra = entry.role || (entry.pairNo ? `第${entry.pairNo}组` : '');
    lines.push([
      PROJECTS[entry.project]?.name || entry.project,
      GRADE_NAMES[entry.grade - 1] || '',
      `${entry.classNo}班`,
      entry.name,
      entry.gender,
      extra,
      distanceFor(entry.project, entry.grade),
      formatter.format(new Date(entry.createdAt))
    ].map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

async function serveAsset(request, env, pathname) {
  let assetRequest = request;
  if (pathname === '/admin' || pathname === '/admin/') {
    assetRequest = new Request(new URL('/admin.html', request.url), request);
  }
  const response = await env.ASSETS.fetch(assetRequest);
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(securityHeaders())) headers.set(key, value);
  if (/\.(?:html|js|css)$/.test(new URL(request.url).pathname) || pathname === '/admin') {
    headers.set('Cache-Control', 'no-cache');
  }
  return new Response(request.method === 'HEAD' ? null : response.body, {
    status: response.status,
    headers
  });
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const database = new D1RegistrationDatabase(env.DB);

  if (pathname === '/api/health' && request.method === 'GET') {
    return jsonResponse(200, { ok: true });
  }

  if (pathname === '/api/catalog' && request.method === 'GET') {
    return jsonResponse(200, getPublicCatalog());
  }

  if (pathname === '/api/quota' && request.method === 'GET') {
    const project = String(url.searchParams.get('project') || '');
    const grade = Number(url.searchParams.get('grade'));
    const classNo = Number(url.searchParams.get('classNo'));
    if (!PROJECTS[project] || !Number.isInteger(grade) || !Number.isInteger(classNo)) {
      throw new ValidationError('查询参数不正确');
    }
    return jsonResponse(200, {
      summary: await database.quotaSummary(project, grade, classNo)
    });
  }

  if (pathname === '/api/registrations' && request.method === 'POST') {
    checkSameOrigin(request);
    if (rateLimited(registrationBuckets, clientIp(request), 300, 10 * 60 * 1000)) {
      throw new ValidationError('提交过于频繁，请稍后再试', 'RATE_LIMITED', 429);
    }
    const body = await readJson(request);
    const result = await database.createRegistration(body);
    return jsonResponse(201, { ok: true, message: '报名成功', id: result.id });
  }

  if (pathname === '/api/registrations') {
    return methodNotAllowed(['POST']);
  }

  if (pathname === '/api/admin/session' && request.method === 'GET') {
    return jsonResponse(200, {
      authenticated: await isAuthenticated(request, database)
    });
  }

  if (pathname === '/api/admin/login' && request.method === 'POST') {
    checkSameOrigin(request);
    if (rateLimited(loginBuckets, clientIp(request), 10, 10 * 60 * 1000)) {
      throw new ValidationError('登录尝试过多，请10分钟后再试', 'RATE_LIMITED', 429);
    }
    const body = await readJson(request);
    if (!await secureEqual(body.password || '', env.ADMIN_PASSWORD)) {
      throw new ValidationError('管理员密码不正确', 'INVALID_CREDENTIALS', 401);
    }
    const token = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    await database.createSession(await sha256Hex(token), Date.now() + SESSION_DURATION_MS);
    return jsonResponse(200, { ok: true }, {
      'Set-Cookie': sessionCookie(token, url.protocol === 'https:')
    });
  }

  if (pathname === '/api/admin/logout' && request.method === 'POST') {
    checkSameOrigin(request);
    const token = adminToken(request);
    if (token) await database.deleteSession(await sha256Hex(token));
    return jsonResponse(200, { ok: true }, {
      'Set-Cookie': expiredSessionCookie(url.protocol === 'https:')
    });
  }

  if (pathname.startsWith('/api/admin/') && !await isAuthenticated(request, database)) {
    return jsonResponse(401, {
      error: '请先登录管理后台',
      code: 'UNAUTHORIZED'
    });
  }

  if (pathname === '/api/admin/registrations' && request.method === 'GET') {
    return jsonResponse(200, {
      entries: await database.listRegistrations()
    });
  }

  if (pathname === '/api/admin/registrations' && request.method === 'DELETE') {
    checkSameOrigin(request);
    const body = await readJson(request);
    if (body.confirmation !== 'CLEAR_ALL') {
      throw new ValidationError('清空确认信息不正确');
    }
    return jsonResponse(200, {
      ok: true,
      deleted: await database.clearRegistrations()
    });
  }

  const deleteMatch = pathname.match(/^\/api\/admin\/registrations\/([a-zA-Z0-9-]+)$/);
  if (deleteMatch && request.method === 'DELETE') {
    checkSameOrigin(request);
    if (!await database.deleteRegistration(deleteMatch[1])) {
      return jsonResponse(404, { error: '报名记录不存在', code: 'NOT_FOUND' });
    }
    return jsonResponse(200, { ok: true });
  }

  if (pathname === '/api/admin/export.json' && request.method === 'GET') {
    const entries = await database.listRegistrations();
    return textResponse(200, JSON.stringify(entries, null, 2), 'application/json; charset=utf-8', {
      'Content-Disposition': 'attachment; filename="winter-games-registrations.json"'
    });
  }

  if (pathname === '/api/admin/export.csv' && request.method === 'GET') {
    const entries = await database.listRegistrations();
    return textResponse(200, formatCsv(entries), 'text/csv; charset=utf-8', {
      'Content-Disposition': 'attachment; filename="winter-games-registrations.csv"'
    });
  }

  if (pathname === '/api/admin/import' && request.method === 'POST') {
    checkSameOrigin(request);
    const body = await readJson(request);
    const entries = Array.isArray(body) ? body : body.entries;
    return jsonResponse(200, {
      ok: true,
      imported: await database.importRegistrations(entries, body.replace !== false)
    });
  }

  return jsonResponse(404, { error: '接口不存在', code: 'NOT_FOUND' });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        return await handleApi(request, env);
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return methodNotAllowed(['GET', 'HEAD']);
      }
      return await serveAsset(request, env, url.pathname);
    } catch (error) {
      if (error instanceof ValidationError) {
        return jsonResponse(error.status || 400, {
          error: error.message,
          code: error.code || 'INVALID_INPUT'
        });
      }
      console.error(error);
      return jsonResponse(500, {
        error: '服务器暂时无法处理请求，请稍后重试',
        code: 'INTERNAL_ERROR'
      });
    }
  }
};
