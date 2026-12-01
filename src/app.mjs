import { createServer } from 'node:http';
import {
  createHash,
  randomBytes,
  timingSafeEqual
} from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GRADE_NAMES,
  PROJECTS,
  distanceFor,
  getPublicCatalog
} from './catalog.mjs';
import {
  createDatabase,
  ValidationError
} from './database.mjs';

const MODULE_DIR = fileURLToPath(new URL('.', import.meta.url));
const DEFAULT_PUBLIC_DIR = join(MODULE_DIR, '..', 'public');
const SESSION_COOKIE = 'pj_admin_session';
const SESSION_DURATION_MS = 12 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 256 * 1024;

const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/admin', ['admin.html', 'text/html; charset=utf-8']],
  ['/admin/', ['admin.html', 'text/html; charset=utf-8']],
  ['/admin.html', ['admin.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/common.js', ['common.js', 'text/javascript; charset=utf-8']],
  ['/public.js', ['public.js', 'text/javascript; charset=utf-8']],
  ['/admin.js', ['admin.js', 'text/javascript; charset=utf-8']],
  ['/order-book.js', ['order-book.js', 'text/javascript; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']]
]);

function hash(value) {
  return createHash('sha256').update(String(value)).digest();
}

function safeEqual(left, right) {
  return timingSafeEqual(hash(left), hash(right));
}

function parseCookies(header = '') {
  const cookies = {};
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

function normalizeIp(ip = '') {
  return String(ip).replace(/^::ffff:/, '') || 'unknown';
}

function requestIp(request) {
  return normalizeIp(
    request.headers['cf-connecting-ip'] ||
    request.headers['x-real-ip'] ||
    request.headers['x-forwarded-for']?.split(',')[0] ||
    request.socket.remoteAddress
  );
}

function isSecureRequest(request) {
  return request.socket.encrypted ||
    String(request.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function createRateLimiter({ limit, windowMs }) {
  const buckets = new Map();

  return function check(key) {
    const now = Date.now();
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    existing.count += 1;
    return existing.count <= limit;
  };
}

function applySecurityHeaders(request, response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Referrer-Policy', 'same-origin');
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  response.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'self'; connect-src 'self'; form-action 'self'; " +
    "frame-ancestors 'none'; img-src 'self' data:; object-src 'none'; " +
    "script-src 'self'; style-src 'self'"
  );
  if (isSecureRequest(request)) {
    response.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  response.end(body);
}

function sendText(response, status, body, contentType = 'text/plain; charset=utf-8') {
  response.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  response.end(body);
}

function methodNotAllowed(response, methods) {
  response.setHeader('Allow', methods.join(', '));
  sendJson(response, 405, { error: '请求方式不正确', code: 'METHOD_NOT_ALLOWED' });
}

async function readJsonBody(request) {
  const contentType = String(request.headers['content-type'] || '');
  if (!contentType.startsWith('application/json')) {
    throw new ValidationError('请求格式不正确', 'UNSUPPORTED_MEDIA_TYPE', 415);
  }

  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) {
      throw new ValidationError('提交内容过大', 'BODY_TOO_LARGE', 413);
    }
    chunks.push(chunk);
  }

  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ValidationError('提交内容不是有效的 JSON', 'INVALID_JSON', 400);
  }
}

function checkSameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return;
  try {
    if (new URL(origin).host !== request.headers.host) {
      throw new ValidationError('请求来源不正确', 'BAD_ORIGIN', 403);
    }
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError('请求来源不正确', 'BAD_ORIGIN', 403);
  }
}

function setSessionCookie(request, response, token) {
  const secure = isSecureRequest(request) ? '; Secure' : '';
  response.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DURATION_MS / 1000}${secure}`
  );
}

function clearSessionCookie(response) {
  response.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`
  );
}

function adminTokenFromRequest(request) {
  return parseCookies(request.headers.cookie)[SESSION_COOKIE] || '';
}

function sessionHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

function formatCsv(entries) {
  const fields = [
    '项目',
    '年级',
    '班级',
    '姓名',
    '性别',
    '角色/组次',
    '距离/备注',
    '报名时间'
  ];
  const escapeCell = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const lines = [fields.map(escapeCell).join(',')];
  for (const entry of entries) {
    const extra = entry.role || (entry.pairNo ? `第${entry.pairNo}组` : '');
    lines.push([
      PROJECTS[entry.project]?.name || entry.project,
      GRADE_NAMES[entry.grade - 1] || '',
      `${entry.classNo}班`,
      entry.name,
      entry.gender,
      extra,
      distanceFor(entry.project, entry.grade) || '',
      new Date(entry.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
    ].map(escapeCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

export async function createRegistrationServer({
  dbPath,
  databaseUrl,
  adminPassword,
  publicDir = DEFAULT_PUBLIC_DIR,
  logger = console
}) {
  if (!adminPassword || String(adminPassword).length < 8) {
    throw new Error('ADMIN_PASSWORD must contain at least 8 characters');
  }

  const database = await createDatabase({
    dbPath,
    connectionString: databaseUrl
  });
  const registrationLimiter = createRateLimiter({ limit: 300, windowMs: 10 * 60 * 1000 });
  const loginLimiter = createRateLimiter({ limit: 10, windowMs: 10 * 60 * 1000 });

  async function isAuthenticated(request) {
    const token = adminTokenFromRequest(request);
    return Boolean(token) && await database.hasSession(sessionHash(token));
  }

  async function requireAdmin(request, response) {
    if (!await isAuthenticated(request)) {
      sendJson(response, 401, { error: '请先登录管理后台', code: 'UNAUTHORIZED' });
      return false;
    }
    return true;
  }

  async function serveStatic(pathname, request, response) {
    const route = STATIC_FILES.get(pathname);
    if (!route) return false;
    const [filename, contentType] = route;
    const absolutePath = normalize(join(publicDir, filename));
    if (!absolutePath.startsWith(normalize(publicDir))) return false;

    try {
      const content = await readFile(absolutePath);
      response.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': content.length,
        'Cache-Control': 'no-cache'
      });
      response.end(request.method === 'HEAD' ? undefined : content);
      return true;
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  }

  const server = createServer(async (request, response) => {
    applySecurityHeaders(request, response);

    let url;
    try {
      url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    } catch {
      sendJson(response, 400, { error: '请求地址不正确', code: 'BAD_URL' });
      return;
    }
    const pathname = url.pathname;

    try {
      if (pathname === '/api/health' && request.method === 'GET') {
        sendJson(response, 200, { ok: true });
        return;
      }

      if (pathname === '/api/catalog' && request.method === 'GET') {
        sendJson(response, 200, getPublicCatalog());
        return;
      }

      if (pathname === '/api/quota' && request.method === 'GET') {
        const project = String(url.searchParams.get('project') || '');
        const grade = Number(url.searchParams.get('grade'));
        const classNo = Number(url.searchParams.get('classNo'));
        if (!PROJECTS[project] || !Number.isInteger(grade) || !Number.isInteger(classNo)) {
          throw new ValidationError('查询参数不正确');
        }
        sendJson(response, 200, {
          summary: await database.quotaSummary(project, grade, classNo)
        });
        return;
      }

      if (pathname === '/api/registrations' && request.method === 'POST') {
        checkSameOrigin(request);
        if (!registrationLimiter(requestIp(request))) {
          throw new ValidationError('提交过于频繁，请稍后再试', 'RATE_LIMITED', 429);
        }
        const body = await readJsonBody(request);
        const result = await database.createRegistration(body);
        sendJson(response, 201, {
          ok: true,
          message: '报名成功',
          id: result.id
        });
        return;
      }

      if (pathname === '/api/registrations') {
        methodNotAllowed(response, ['POST']);
        return;
      }

      if (pathname === '/api/admin/session' && request.method === 'GET') {
        sendJson(response, 200, { authenticated: await isAuthenticated(request) });
        return;
      }

      if (pathname === '/api/admin/login' && request.method === 'POST') {
        checkSameOrigin(request);
        if (!loginLimiter(requestIp(request))) {
          throw new ValidationError('登录尝试过多，请10分钟后再试', 'RATE_LIMITED', 429);
        }
        const body = await readJsonBody(request);
        if (!safeEqual(body.password || '', adminPassword)) {
          throw new ValidationError('管理员密码不正确', 'INVALID_CREDENTIALS', 401);
        }
        const token = randomBytes(32).toString('base64url');
        await database.createSession(sessionHash(token), Date.now() + SESSION_DURATION_MS);
        setSessionCookie(request, response, token);
        sendJson(response, 200, { ok: true });
        return;
      }

      if (pathname === '/api/admin/logout' && request.method === 'POST') {
        checkSameOrigin(request);
        const token = adminTokenFromRequest(request);
        if (token) await database.deleteSession(sessionHash(token));
        clearSessionCookie(response);
        sendJson(response, 200, { ok: true });
        return;
      }

      if (pathname.startsWith('/api/admin/') && !(await requireAdmin(request, response))) {
        return;
      }

      if (pathname === '/api/admin/registrations' && request.method === 'GET') {
        sendJson(response, 200, { entries: await database.listRegistrations() });
        return;
      }

      if (pathname === '/api/admin/registrations' && request.method === 'DELETE') {
        checkSameOrigin(request);
        const body = await readJsonBody(request);
        if (body.confirmation !== 'CLEAR_ALL') {
          throw new ValidationError('清空确认信息不正确');
        }
        const deleted = await database.clearRegistrations();
        sendJson(response, 200, { ok: true, deleted });
        return;
      }

      const deleteMatch = pathname.match(/^\/api\/admin\/registrations\/([a-zA-Z0-9-]+)$/);
      if (deleteMatch && request.method === 'DELETE') {
        checkSameOrigin(request);
        const deleted = await database.deleteRegistration(deleteMatch[1]);
        if (!deleted) {
          sendJson(response, 404, { error: '报名记录不存在', code: 'NOT_FOUND' });
          return;
        }
        sendJson(response, 200, { ok: true });
        return;
      }

      if (pathname === '/api/admin/export.json' && request.method === 'GET') {
        const entries = await database.listRegistrations();
        const date = new Date().toISOString().slice(0, 10);
        const body = JSON.stringify(entries, null, 2);
        response.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="winter-games-${date}.json"`,
          'Content-Length': Buffer.byteLength(body),
          'Cache-Control': 'no-store'
        });
        response.end(body);
        return;
      }

      if (pathname === '/api/admin/export.csv' && request.method === 'GET') {
        const entries = await database.listRegistrations();
        const date = new Date().toISOString().slice(0, 10);
        const body = formatCsv(entries);
        response.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="winter-games-${date}.csv"`,
          'Content-Length': Buffer.byteLength(body),
          'Cache-Control': 'no-store'
        });
        response.end(body);
        return;
      }

      if (pathname === '/api/admin/import' && request.method === 'POST') {
        checkSameOrigin(request);
        const body = await readJsonBody(request);
        const entries = Array.isArray(body) ? body : body.entries;
        const imported = await database.importRegistrations(entries, body.replace !== false);
        sendJson(response, 200, { ok: true, imported });
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(response, 404, { error: '接口不存在', code: 'NOT_FOUND' });
        return;
      }

      if (request.method !== 'GET' && request.method !== 'HEAD') {
        methodNotAllowed(response, ['GET', 'HEAD']);
        return;
      }

      if (await serveStatic(pathname, request, response)) return;
      sendText(response, 404, '页面不存在');
    } catch (error) {
      if (error instanceof ValidationError) {
        sendJson(response, error.status || 400, {
          error: error.message,
          code: error.code || 'INVALID_INPUT'
        });
        return;
      }
      logger.error(error);
      if (!response.headersSent) {
        sendJson(response, 500, {
          error: '服务器暂时无法处理请求，请稍后重试',
          code: 'INTERNAL_ERROR'
        });
      } else {
        response.end();
      }
    }
  });

  server.on('close', () => {
    Promise.resolve(database.close()).catch((error) => logger.error(error));
  });
  return server;
}
