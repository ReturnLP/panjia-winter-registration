import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { CLASS_COUNTS, PROJECTS } from './catalog.mjs';

export class ValidationError extends Error {
  constructor(message, code = 'INVALID_INPUT', status = 400) {
    super(message);
    this.name = 'ValidationError';
    this.code = code;
    this.status = status;
  }
}

function cleanName(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

function assertInteger(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number)) {
    throw new ValidationError(`${label}格式不正确`);
  }
  return number;
}

export function normalizeRegistration(input) {
  const projectKey = String(input?.project ?? '');
  const project = PROJECTS[projectKey];
  if (!project) {
    throw new ValidationError('请选择有效的比赛项目');
  }

  const grade = assertInteger(input?.grade, '年级');
  if (!project.grades.includes(grade)) {
    throw new ValidationError('该年级不能报名此项目');
  }

  const classNo = assertInteger(input?.classNo, '班级');
  if (classNo < 1 || classNo > CLASS_COUNTS[grade]) {
    throw new ValidationError('班级选择不正确');
  }

  const name = cleanName(input?.name);
  const nameLength = Array.from(name).length;
  if (nameLength < 2 || nameLength > 30) {
    throw new ValidationError('学生姓名须为2至30个字符');
  }
  if (/[\u0000-\u001f\u007f<>]/.test(name)) {
    throw new ValidationError('学生姓名包含不支持的字符');
  }

  let gender = '不限';
  if (project.genderRequired) {
    gender = String(input?.gender ?? '');
    if (!['男', '女'].includes(gender)) {
      throw new ValidationError('请选择性别');
    }
  }

  let role = '';
  if (project.roles) {
    role = String(input?.role ?? '');
    if (!project.roles.includes(role)) {
      throw new ValidationError('请选择场上角色');
    }
  }

  let pairNo = null;
  if (project.pairs) {
    pairNo = assertInteger(input?.pairNo, '组别');
    if (pairNo < 1 || pairNo > project.pairs) {
      throw new ValidationError('双人组号选择不正确');
    }
  }

  return {
    project: projectKey,
    grade,
    classNo,
    name,
    gender,
    role,
    pairNo
  };
}

export class RegistrationDatabase {
  constructor(path) {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true });
    }
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS registrations (
        id TEXT PRIMARY KEY,
        project TEXT NOT NULL,
        grade INTEGER NOT NULL,
        class_no INTEGER NOT NULL,
        name TEXT NOT NULL COLLATE NOCASE,
        gender TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT '',
        pair_no INTEGER,
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS registrations_unique_entry
        ON registrations(project, grade, class_no, name COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS registrations_project_class
        ON registrations(project, grade, class_no);
      CREATE TABLE IF NOT EXISTS admin_sessions (
        token_hash TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS admin_sessions_expiry
        ON admin_sessions(expires_at);
    `);
  }

  close() {
    this.db.close();
  }

  quotaSummary(projectKey, grade, classNo) {
    const project = PROJECTS[projectKey];
    if (!project) {
      throw new ValidationError('比赛项目不存在');
    }
    if (!project.grades.includes(grade) || classNo < 1 || classNo > CLASS_COUNTS[grade]) {
      return { total: 0, male: 0, female: 0, roles: {}, pairs: {} };
    }

    const rows = this.db.prepare(`
      SELECT gender, role, pair_no, COUNT(*) AS count
      FROM registrations
      WHERE project = ? AND grade = ? AND class_no = ?
      GROUP BY gender, role, pair_no
    `).all(projectKey, grade, classNo);

    const summary = { total: 0, male: 0, female: 0, roles: {}, pairs: {} };
    for (const row of rows) {
      const count = Number(row.count);
      summary.total += count;
      if (row.gender === '男') summary.male += count;
      if (row.gender === '女') summary.female += count;
      if (row.role) summary.roles[row.role] = (summary.roles[row.role] || 0) + count;
      if (row.pair_no) summary.pairs[row.pair_no] = (summary.pairs[row.pair_no] || 0) + count;
    }
    return summary;
  }

  countFor(entry, field, value) {
    const column = {
      gender: 'gender',
      role: 'role',
      pairNo: 'pair_no'
    }[field];
    if (!column) throw new Error(`Unsupported quota field: ${field}`);
    return Number(this.db.prepare(`
      SELECT COUNT(*) AS count
      FROM registrations
      WHERE project = ? AND grade = ? AND class_no = ? AND ${column} = ?
    `).get(entry.project, entry.grade, entry.classNo, value).count);
  }

  assertCapacity(entry) {
    const project = PROJECTS[entry.project];
    const classCount = Number(this.db.prepare(`
      SELECT COUNT(*) AS count
      FROM registrations
      WHERE project = ? AND grade = ? AND class_no = ?
    `).get(entry.project, entry.grade, entry.classNo).count);

    if (project.quota.total !== undefined) {
      if (classCount >= project.quota.total) {
        throw new ValidationError(
          `${processClassLabel(entry)}${project.name}已报满（上限${project.quota.total}人）`,
          'QUOTA_FULL',
          409
        );
      }
    } else {
      const limit = project.quota[entry.gender === '男' ? 'male' : 'female'];
      if (this.countFor(entry, 'gender', entry.gender) >= limit) {
        throw new ValidationError(
          `${processClassLabel(entry)}${entry.gender}生${project.name}已报满（上限${limit}人）`,
          'QUOTA_FULL',
          409
        );
      }
    }

    if (entry.role) {
      const roleLimit = project.rolesets[entry.role];
      if (this.countFor(entry, 'role', entry.role) >= roleLimit) {
        throw new ValidationError(
          `本班“${entry.role}”已报满（上限${roleLimit}人）`,
          'QUOTA_FULL',
          409
        );
      }
    }

    if (entry.pairNo) {
      const pairLimit = project.pairSize;
      if (this.countFor(entry, 'pairNo', entry.pairNo) >= pairLimit) {
        throw new ValidationError(
          `第${entry.pairNo}组已满（每组上限${pairLimit}人）`,
          'QUOTA_FULL',
          409
        );
      }
    }

    const duplicate = this.db.prepare(`
      SELECT id FROM registrations
      WHERE project = ? AND grade = ? AND class_no = ? AND name = ? COLLATE NOCASE
    `).get(entry.project, entry.grade, entry.classNo, entry.name);
    if (duplicate) {
      throw new ValidationError('该同学在本项目本班已报名，请勿重复提交', 'DUPLICATE', 409);
    }
  }

  createRegistration(input) {
    const entry = normalizeRegistration(input);
    const id = randomUUID();
    const createdAt = new Date().toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertCapacity(entry);
      this.db.prepare(`
        INSERT INTO registrations
          (id, project, grade, class_no, name, gender, role, pair_no, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        entry.project,
        entry.grade,
        entry.classNo,
        entry.name,
        entry.gender,
        entry.role,
        entry.pairNo,
        createdAt
      );
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      if (String(error.message).includes('UNIQUE constraint failed')) {
        throw new ValidationError('该同学在本项目本班已报名，请勿重复提交', 'DUPLICATE', 409);
      }
      throw error;
    }

    return { id, createdAt };
  }

  listRegistrations() {
    return this.db.prepare(`
      SELECT id, project, grade, class_no AS classNo, name, gender, role,
             pair_no AS pairNo, created_at AS createdAt
      FROM registrations
      ORDER BY project, grade, class_no, name COLLATE NOCASE
    `).all().map((row) => ({ ...row }));
  }

  deleteRegistration(id) {
    const result = this.db.prepare('DELETE FROM registrations WHERE id = ?').run(id);
    return result.changes > 0;
  }

  clearRegistrations() {
    const result = this.db.prepare('DELETE FROM registrations').run();
    return Number(result.changes);
  }

  importRegistrations(inputs, replace = true) {
    if (!Array.isArray(inputs)) {
      throw new ValidationError('导入文件格式不正确');
    }
    if (inputs.length > 10000) {
      throw new ValidationError('单次导入不能超过10000条记录');
    }
    const normalized = inputs.map((entry) => normalizeRegistration(entry));
    const now = new Date().toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (replace) this.db.exec('DELETE FROM registrations');
      const insert = this.db.prepare(`
        INSERT INTO registrations
          (id, project, grade, class_no, name, gender, role, pair_no, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const entry of normalized) {
        insert.run(
          randomUUID(),
          entry.project,
          entry.grade,
          entry.classNo,
          entry.name,
          entry.gender,
          entry.role,
          entry.pairNo,
          now
        );
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      if (String(error.message).includes('UNIQUE constraint failed')) {
        throw new ValidationError('导入数据中有重复报名记录', 'DUPLICATE', 409);
      }
      throw error;
    }
    return normalized.length;
  }

  createSession(tokenHash, expiresAt) {
    this.db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').run(Date.now());
    this.db.prepare(`
      INSERT INTO admin_sessions (token_hash, expires_at, created_at)
      VALUES (?, ?, ?)
    `).run(tokenHash, expiresAt, Date.now());
  }

  hasSession(tokenHash) {
    const row = this.db.prepare(`
      SELECT token_hash AS tokenHash FROM admin_sessions
      WHERE token_hash = ? AND expires_at > ?
    `).get(tokenHash, Date.now());
    return Boolean(row);
  }

  deleteSession(tokenHash) {
    this.db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(tokenHash);
  }
}

function processClassLabel(entry) {
  const names = ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级'];
  return `${names[entry.grade - 1]}${entry.classNo}班`;
}
