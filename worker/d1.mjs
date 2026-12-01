import { CLASS_COUNTS, PROJECTS } from '../src/catalog.mjs';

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

function classLabel(entry) {
  const names = ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级'];
  return `${names[entry.grade - 1]}${entry.classNo}班`;
}

export class D1RegistrationDatabase {
  constructor(db) {
    this.db = db;
  }

  async quotaSummary(projectKey, grade, classNo) {
    const project = PROJECTS[projectKey];
    if (!project) {
      throw new ValidationError('比赛项目不存在');
    }
    if (!project.grades.includes(grade) || classNo < 1 || classNo > CLASS_COUNTS[grade]) {
      return { total: 0, male: 0, female: 0, roles: {}, pairs: {} };
    }

    const result = await this.db.prepare(`
      SELECT gender, role, pair_no, COUNT(*) AS count
      FROM registrations
      WHERE project = ? AND grade = ? AND class_no = ?
      GROUP BY gender, role, pair_no
    `).bind(projectKey, grade, classNo).all();

    const summary = { total: 0, male: 0, female: 0, roles: {}, pairs: {} };
    for (const row of result.results) {
      const count = Number(row.count);
      summary.total += count;
      if (row.gender === '男') summary.male += count;
      if (row.gender === '女') summary.female += count;
      if (row.role) summary.roles[row.role] = (summary.roles[row.role] || 0) + count;
      if (row.pair_no) summary.pairs[row.pair_no] = (summary.pairs[row.pair_no] || 0) + count;
    }
    return summary;
  }

  async createRegistration(input) {
    const entry = normalizeRegistration(input);
    const project = PROJECTS[entry.project];
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const conditions = [];
    const params = [
      id,
      entry.project,
      entry.grade,
      entry.classNo,
      entry.name,
      entry.gender,
      entry.role,
      entry.pairNo,
      createdAt,
      entry.project,
      entry.grade,
      entry.classNo
    ];

    if (project.quota.total !== undefined) {
      conditions.push(`(
        SELECT COUNT(*) FROM registrations
        WHERE project = ? AND grade = ? AND class_no = ?
      ) < ?`);
      params.push(project.quota.total);
    } else {
      conditions.push(`(
        SELECT COUNT(*) FROM registrations
        WHERE project = ? AND grade = ? AND class_no = ? AND gender = ?
      ) < ?`);
      params.push(entry.gender, project.quota[entry.gender === '男' ? 'male' : 'female']);
    }

    if (entry.role) {
      conditions.push(`(
        SELECT COUNT(*) FROM registrations
        WHERE project = ? AND grade = ? AND class_no = ? AND role = ?
      ) < ?`);
      params.push(project.rolesets[entry.role]);
      const insertAt = params.length - 1;
      params.splice(insertAt, 0, entry.project, entry.grade, entry.classNo, entry.role);
    }

    if (entry.pairNo) {
      conditions.push(`(
        SELECT COUNT(*) FROM registrations
        WHERE project = ? AND grade = ? AND class_no = ? AND pair_no = ?
      ) < ?`);
      params.push(project.pairSize);
      const insertAt = params.length - 1;
      params.splice(insertAt, 0, entry.project, entry.grade, entry.classNo, entry.pairNo);
    }

    conditions.push(`
      NOT EXISTS (
        SELECT 1 FROM registrations
        WHERE project = ? AND grade = ? AND class_no = ? AND name = ? COLLATE NOCASE
      )
    `);
    params.push(entry.project, entry.grade, entry.classNo, entry.name);

    const sql = `
      INSERT INTO registrations
        (id, project, grade, class_no, name, gender, role, pair_no, created_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE ${conditions.join(' AND ')}
    `;

    try {
      const result = await this.db.prepare(sql).bind(...params).run();
      if (result.meta.changes === 1) {
        return { id, createdAt };
      }
    } catch (error) {
      if (String(error.message).includes('UNIQUE constraint failed')) {
        throw new ValidationError('该同学在本项目本班已报名，请勿重复提交', 'DUPLICATE', 409);
      }
      throw error;
    }

    const duplicate = await this.db.prepare(`
      SELECT id FROM registrations
      WHERE project = ? AND grade = ? AND class_no = ? AND name = ? COLLATE NOCASE
    `).bind(entry.project, entry.grade, entry.classNo, entry.name).first();
    if (duplicate) {
      throw new ValidationError('该同学在本项目本班已报名，请勿重复提交', 'DUPLICATE', 409);
    }

    if (project.quota.total !== undefined) {
      throw new ValidationError(
        `${classLabel(entry)}${project.name}已报满（上限${project.quota.total}人）`,
        'QUOTA_FULL',
        409
      );
    }
    throw new ValidationError(
      `${classLabel(entry)}${entry.gender}生${project.name}已报满`,
      'QUOTA_FULL',
      409
    );
  }

  async listRegistrations() {
    const result = await this.db.prepare(`
      SELECT id, project, grade, class_no AS classNo, name, gender, role,
             pair_no AS pairNo, created_at AS createdAt
      FROM registrations
      ORDER BY project, grade, class_no, name COLLATE NOCASE
    `).all();
    return result.results;
  }

  async deleteRegistration(id) {
    const result = await this.db.prepare('DELETE FROM registrations WHERE id = ?').bind(id).run();
    return result.meta.changes > 0;
  }

  async clearRegistrations() {
    const result = await this.db.prepare('DELETE FROM registrations').run();
    return result.meta.changes;
  }

  async importRegistrations(inputs, replace = true) {
    if (!Array.isArray(inputs)) {
      throw new ValidationError('导入文件格式不正确');
    }
    if (inputs.length > 500) {
      throw new ValidationError('免费版单次最多导入500条记录');
    }
    const normalized = inputs.map((entry) => normalizeRegistration(entry));
    const seen = new Set();
    for (const entry of normalized) {
      const key = `${entry.project}:${entry.grade}:${entry.classNo}:${entry.name.toLocaleLowerCase()}`;
      if (seen.has(key)) {
        throw new ValidationError('导入数据中有重复报名记录', 'DUPLICATE', 409);
      }
      seen.add(key);
    }

    if (replace) await this.clearRegistrations();
    const now = new Date().toISOString();
    for (const entry of normalized) {
      await this.db.prepare(`
        INSERT INTO registrations
          (id, project, grade, class_no, name, gender, role, pair_no, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        crypto.randomUUID(),
        entry.project,
        entry.grade,
        entry.classNo,
        entry.name,
        entry.gender,
        entry.role,
        entry.pairNo,
        now
      ).run();
    }
    return normalized.length;
  }

  async createSession(tokenHash, expiresAt) {
    await this.db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').bind(Date.now()).run();
    await this.db.prepare(`
      INSERT INTO admin_sessions (token_hash, expires_at, created_at)
      VALUES (?, ?, ?)
    `).bind(tokenHash, expiresAt, Date.now()).run();
  }

  async hasSession(tokenHash) {
    const session = await this.db.prepare(`
      SELECT token_hash FROM admin_sessions
      WHERE token_hash = ? AND expires_at > ?
    `).bind(tokenHash, Date.now()).first();
    return Boolean(session);
  }

  async deleteSession(tokenHash) {
    await this.db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(tokenHash).run();
  }
}
