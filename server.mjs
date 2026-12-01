import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRegistrationServer } from './src/app.mjs';

function loadEnvFile(filename = '.env') {
  const path = resolve(filename);
  if (!existsSync(path)) return;
  const content = readFileSync(path, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index < 1) continue;
    const key = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile();

const adminPassword = process.env.ADMIN_PASSWORD;
if (!adminPassword || adminPassword.length < 8) {
  console.error('缺少管理员密码。请复制 .env.example 为 .env，并设置 ADMIN_PASSWORD。');
  process.exit(1);
}

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
const dbPath = resolve(process.env.DB_PATH || './data/registrations.db');
const databaseUrl = process.env.DATABASE_URL;

const server = await createRegistrationServer({ dbPath, databaseUrl, adminPassword });

server.listen(port, host, () => {
  console.log(`报名页面：http://localhost:${port}`);
  console.log(`管理后台：http://localhost:${port}/admin`);
  console.log(`数据库：${databaseUrl ? 'PostgreSQL' : dbPath}`);
});

function shutdown(signal) {
  console.log(`收到 ${signal}，正在停止服务...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
