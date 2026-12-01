import {
  apiJson,
  escapeHtml,
  extraLabel,
  formatDateTime,
  PROJECT_ORDER
} from './common.js';
import {
  buildRunningHeats,
  seededShuffle
} from './order-book.js';

const $ = (id) => document.getElementById(id);
const ORDER_SEED_KEY = 'pj_winter_order_book_seed';

function createArrangementSeed() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function loadArrangementSeed() {
  try {
    const stored = sessionStorage.getItem(ORDER_SEED_KEY);
    if (stored) return stored;
    const created = createArrangementSeed();
    sessionStorage.setItem(ORDER_SEED_KEY, created);
    return created;
  } catch {
    return createArrangementSeed();
  }
}

const state = {
  catalog: null,
  projects: {},
  entries: [],
  view: 'roster',
  toastTimer: null,
  arrangementSeed: loadArrangementSeed()
};

function authenticatedEntries() {
  return state.entries.map((entry) => {
    const project = state.projects[entry.project];
    return {
      ...entry,
      projectName: project?.name || entry.project,
      gradeName: state.catalog.gradeNames[entry.grade - 1] || '',
      distance: project?.distanceByGrade?.[entry.grade] || '',
      classText: `${state.catalog.gradeNames[entry.grade - 1] || ''}${entry.classNo}班`
    };
  });
}

function showLogin(message = '') {
  $('dashboard-view').hidden = true;
  $('login-view').hidden = false;
  $('admin-password')?.focus();
  const loginMessage = $('login-message');
  loginMessage.textContent = message;
  loginMessage.hidden = !message;
}

function showDashboard() {
  $('login-view').hidden = true;
  $('dashboard-view').hidden = false;
}

function showDashboardMessage(message, type = 'error') {
  const box = $('dashboard-message');
  box.textContent = message;
  box.className = `notice notice-${type}`;
  box.hidden = !message;
  if (message) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function toast(message, type = 'success') {
  const element = $('toast');
  element.textContent = message;
  element.className = `toast toast-${type}`;
  element.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    element.hidden = true;
  }, 3200);
}

function setButtonBusy(button, busy, busyText = '处理中...') {
  if (!button.dataset.originalText) button.dataset.originalText = button.textContent;
  button.disabled = busy;
  button.textContent = busy ? busyText : button.dataset.originalText;
}

function handleAuthError(error) {
  if (error.status === 401) {
    showLogin('登录已过期，请重新输入管理员密码。');
    return true;
  }
  return false;
}

function renderNavigation() {
  document.querySelectorAll('.admin-nav-item').forEach((button) => {
    const selected = button.dataset.view === state.view;
    button.classList.toggle('active', selected);
  });
  document.querySelectorAll('.admin-view').forEach((section) => {
    section.hidden = section.id !== `admin-view-${state.view}`;
  });
}

function renderStats() {
  const entries = authenticatedEntries();
  const classes = new Set(entries.map((entry) => `${entry.grade}-${entry.classNo}`));
  const stats = [
    { value: entries.length, label: '报名记录' },
    { value: classes.size, label: '覆盖班级' }
  ];
  for (const key of PROJECT_ORDER) {
    stats.push({
      value: entries.filter((entry) => entry.project === key).length,
      label: state.projects[key].name
    });
  }

  $('stats-box').innerHTML = stats.map((item, index) => `
    <article class="stat-item ${index < 2 ? 'stat-emphasis' : ''}">
      <strong>${item.value}</strong>
      <span>${escapeHtml(item.label)}</span>
    </article>
  `).join('');
}

function filteredEntries() {
  const project = $('filter-project').value;
  const grade = $('filter-grade').value;
  const search = $('search-input').value.trim().toLocaleLowerCase('zh-CN');
  return authenticatedEntries()
    .filter((entry) => {
      if (project && entry.project !== project) return false;
      if (grade && entry.grade !== Number(grade)) return false;
      if (search) {
        const haystack = `${entry.name} ${entry.classText} ${entry.projectName}`.toLocaleLowerCase('zh-CN');
        if (!haystack.includes(search)) return false;
      }
      return true;
    })
    .sort((left, right) => {
      return PROJECT_ORDER.indexOf(left.project) - PROJECT_ORDER.indexOf(right.project) ||
        left.grade - right.grade ||
        left.classNo - right.classNo ||
        left.name.localeCompare(right.name, 'zh-CN');
    });
}

function renderRoster() {
  const entries = filteredEntries();
  const container = $('roster-table');

  if (!entries.length) {
    const hasAny = state.entries.length > 0;
    container.innerHTML = `
      <div class="empty-state">
        <strong>${hasAny ? '没有符合筛选条件的记录' : '还没有收到报名'}</strong>
        <span>${hasAny ? '调整项目、年级或搜索条件后再试。' : '把报名页面链接发给班主任或家长后，报名记录会出现在这里。'}</span>
      </div>
    `;
    return;
  }

  container.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>项目</th>
          <th>班级</th>
          <th>姓名</th>
          <th>性别</th>
          <th>角色 / 组次</th>
          <th>距离 / 备注</th>
          <th>报名时间</th>
          <th class="action-cell">操作</th>
        </tr>
      </thead>
      <tbody>
        ${entries.map((entry) => `
          <tr>
            <td><span class="project-tag project-${entry.project}">${escapeHtml(entry.projectName)}</span></td>
            <td>${escapeHtml(entry.classText)}</td>
            <td class="name-cell">${escapeHtml(entry.name)}</td>
            <td>${escapeHtml(entry.gender)}</td>
            <td>${escapeHtml(extraLabel(entry))}</td>
            <td>${escapeHtml(entry.distance || '—')}</td>
            <td class="time-cell">${escapeHtml(formatDateTime(entry.createdAt))}</td>
            <td class="action-cell">
              <button class="delete-button" type="button" data-delete-id="${escapeHtml(entry.id)}" data-delete-name="${escapeHtml(entry.name)}">删除</button>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function renderFilters() {
  $('filter-project').innerHTML = '<option value="">全部项目</option>' +
    state.catalog.projects
      .map((project) => `<option value="${project.key}">${escapeHtml(project.name)}</option>`)
      .join('');
  $('filter-grade').innerHTML = '<option value="">全部年级</option>' +
    state.catalog.gradeNames
      .map((grade, index) => `<option value="${index + 1}">${escapeHtml(grade)}</option>`)
      .join('');
}

async function loadEntries({ quiet = false } = {}) {
  const refreshButton = $('refresh-button');
  if (!quiet) setButtonBusy(refreshButton, true, '同步中...');
  try {
    const data = await apiJson('/api/admin/registrations');
    state.entries = data.entries;
    $('nav-count').textContent = state.entries.length;
    $('sync-time').textContent = `已同步 ${new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    }).format(new Date())}`;
    showDashboardMessage('');
    renderStats();
    renderRoster();
    if (state.view === 'book') renderBook();
  } catch (error) {
    if (!handleAuthError(error)) {
      showDashboardMessage(error.message || '报名数据读取失败，请稍后刷新。');
    }
  } finally {
    if (!quiet) setButtonBusy(refreshButton, false);
  }
}

function switchView(view) {
  state.view = view;
  renderNavigation();
  if (view === 'book') renderBook();
}

function groupEntries(entries, keyFunction) {
  const groups = new Map();
  for (const entry of entries) {
    const key = keyFunction(entry);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return groups;
}

function orderedTeamEntries(project, entries, seed) {
  if (!project.pairs) return seededShuffle(entries, seed);
  const pairs = groupEntries(entries, (entry) => entry.pairNo);
  return seededShuffle([...pairs.keys()], `${seed}:pairs`)
    .flatMap((pairNo) => seededShuffle(
      pairs.get(pairNo),
      `${seed}:pair:${pairNo}`
    ));
}

function routeClassOrder(keys, seed) {
  const randomized = seededShuffle(keys, seed);
  return randomized.sort((left, right) => {
    const leftGrade = Number(left.split('-')[0]);
    const rightGrade = Number(right.split('-')[0]);
    return leftGrade - rightGrade;
  });
}

function renderBook() {
  const box = $('book-content');
  const entries = authenticatedEntries();
  if (!entries.length) {
    box.innerHTML = `
      <div class="empty-state">
        <strong>暂无报名数据</strong>
        <span>收到报名后，系统会自动生成比赛秩序册。</span>
      </div>
    `;
    return;
  }

  const today = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  }).format(new Date());

  let html = `
    <div class="book-cover">
      <div class="book-school">武进区潘家小学</div>
      <h1>2026年冬季跳绳、中长跑比赛<br>秩序册</h1>
      <p>（中长跑 · 单摇跳绳 · 长绳绕“8”字 · 双人合作跳绳）</p>
      <div class="book-meta">
        竞赛时间：2026年12月下旬或2027年1月上旬（具体日期另行通知）<br>
        竞赛地点：逸盛田径场 · 逸盛篮球场<br>
        编排日期：${escapeHtml(today)}
      </div>
    </div>
    <section class="book-section page-break">
      <h2>一、竞赛规程</h2>
  `;

  const chineseIndexes = ['一', '二', '三', '四'];
  state.catalog.projects.forEach((project, index) => {
    html += `<h3>（${chineseIndexes[index]}）${escapeHtml(project.name)}</h3><ul class="book-rules">`;
    project.rules.forEach((rule) => {
      html += `<li>${escapeHtml(rule)}</li>`;
    });
    html += '</ul>';
  });
  html += '</section>';

  html += '<section class="book-section page-break"><h2>二、参赛运动员名册</h2>';
  let bib = 1;
  for (const project of state.catalog.projects) {
    const projectEntries = entries.filter((entry) => entry.project === project.key);
    if (!projectEntries.length) continue;
    html += `<h3 class="book-project-title">【${escapeHtml(project.name)}】（${escapeHtml(project.venue)}）　共 ${projectEntries.length} 人</h3>`;
    if (project.key === 'run') {
      html += '<p class="book-arrangement-note">编排说明：按年级、性别分组；每组12至14人，不足12人按实际人数编排；同班选手已尽量分开，起跑顺序随机。</p>';
    }

    if (project.team) {
      const groups = groupEntries(projectEntries, (entry) => `${entry.grade}-${entry.classNo}`);
      const sortedKeys = routeClassOrder(
        [...groups.keys()],
        `${state.arrangementSeed}:team:${project.key}`
      );

      for (const key of sortedKeys) {
        const list = orderedTeamEntries(
          project,
          groups.get(key),
          `${state.arrangementSeed}:team-entry:${project.key}:${key}`
        );
        const first = list[0];
        html += `
          <h4>${escapeHtml(first.classText)}　${escapeHtml(project.name)}</h4>
          <table>
            <thead><tr><th>号码</th><th>姓名</th><th>性别</th><th>${project.roles ? '角色' : '组次'}</th></tr></thead>
            <tbody>
              ${list.map((entry) => `
                <tr>
                  <td>${String(bib++).padStart(3, '0')}</td>
                  <td>${escapeHtml(entry.name)}</td>
                  <td>${escapeHtml(entry.gender)}</td>
                  <td>${escapeHtml(extraLabel(entry))}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      }
    } else if (project.key === 'run') {
      const heats = buildRunningHeats(
        projectEntries,
        `${state.arrangementSeed}:running`
      );
      for (const heat of heats) {
        const genderLabel = heat.gender === '男' ? '男子' : '女子';
        const heatLabel = heat.heatCount > 1
          ? `第 ${heat.heatNumber} 组 / 共 ${heat.heatCount} 组`
          : '决赛组';
        html += `
          <h4 class="book-heat-title">
            <span>${escapeHtml(heat.gradeName)}${genderLabel}组　${escapeHtml(heat.distance)}</span>
            <span class="heat-meta">${heatLabel} · ${heat.entries.length} 人</span>
          </h4>
          <table>
            <thead><tr><th>起跑序号</th><th>号码</th><th>姓名</th><th>班级</th><th>备注</th></tr></thead>
            <tbody>
              ${heat.entries.map((entry, index) => `
                <tr>
                  <td>${index + 1}</td>
                  <td>${String(bib++).padStart(3, '0')}</td>
                  <td>${escapeHtml(entry.name)}</td>
                  <td>${escapeHtml(entry.classText)}</td>
                  <td></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      }
    } else {
      const groups = groupEntries(projectEntries, (entry) => `${entry.grade}-${entry.gender}`);
      const sortedKeys = [...groups.keys()].sort((left, right) => {
        const [leftGrade, leftGender] = left.split('-');
        const [rightGrade, rightGender] = right.split('-');
        return Number(leftGrade) - Number(rightGrade) || leftGender.localeCompare(rightGender, 'zh-CN');
      });

      for (const key of sortedKeys) {
        const list = seededShuffle(
          groups.get(key),
          `${state.arrangementSeed}:individual:${project.key}:${key}`
        );
        const first = list[0];
        html += `
          <h4>${escapeHtml(first.gradeName)}${escapeHtml(first.gender)}组　${escapeHtml(first.distance)}</h4>
          <table>
            <thead><tr><th>序号</th><th>号码</th><th>姓名</th><th>班级</th><th>备注</th></tr></thead>
            <tbody>
              ${list.map((entry, index) => `
                <tr>
                  <td>${index + 1}</td>
                  <td>${String(bib++).padStart(3, '0')}</td>
                  <td>${escapeHtml(entry.name)}</td>
                  <td>${escapeHtml(entry.classText)}</td>
                  <td></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      }
    }
  }
  html += '</section>';

  html += `
    <section class="book-section page-break">
      <h2>三、报名人数统计</h2>
      <table>
        <thead><tr><th>比赛项目</th><th>参赛人数</th><th>参赛班级数</th></tr></thead>
        <tbody>
          ${state.catalog.projects.map((project) => {
            const list = entries.filter((entry) => entry.project === project.key);
            const classes = new Set(list.map((entry) => `${entry.grade}-${entry.classNo}`));
            return `<tr><td>${escapeHtml(project.name)}</td><td>${list.length}</td><td>${classes.size}</td></tr>`;
          }).join('')}
          <tr class="book-total"><th>合计</th><th>${entries.length}</th><th>—</th></tr>
        </tbody>
      </table>
    </section>
  `;

  box.innerHTML = html;
}

async function deleteEntry(id, name) {
  if (!confirm(`确认删除 ${name} 的这条报名记录？`)) return;
  try {
    await apiJson(`/api/admin/registrations/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
    toast('报名记录已删除');
    await loadEntries({ quiet: true });
  } catch (error) {
    if (!handleAuthError(error)) toast(error.message || '删除失败', 'error');
  }
}

async function importFile(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    showDashboardMessage('JSON 文件无法解析，请选择正确的旧版备份文件。');
    return;
  }
  if (!Array.isArray(data)) {
    showDashboardMessage('备份文件格式不正确，文件中应为报名记录数组。');
    return;
  }
  if (!confirm(`即将导入 ${data.length} 条记录，并覆盖当前全部在线报名。是否继续？`)) return;

  try {
    const result = await apiJson('/api/admin/import', {
      method: 'POST',
      body: JSON.stringify({ entries: data, replace: true })
    });
    showDashboardMessage(`成功导入 ${result.imported} 条报名记录。`, 'success');
    await loadEntries({ quiet: true });
    toast('旧版报名数据已导入');
  } catch (error) {
    if (!handleAuthError(error)) {
      showDashboardMessage(error.message || '导入失败，请检查备份文件。');
    }
  }
}

async function clearAllEntries() {
  const confirmation = prompt('此操作不可恢复。请输入“清空全部”以继续：');
  if (confirmation !== '清空全部') return;
  if (!confirm(`当前共有 ${state.entries.length} 条报名记录。确定全部删除吗？`)) return;

  try {
    await apiJson('/api/admin/registrations', {
      method: 'DELETE',
      body: JSON.stringify({ confirmation: 'CLEAR_ALL' })
    });
    toast('全部报名数据已清空');
    await loadEntries({ quiet: true });
  } catch (error) {
    if (!handleAuthError(error)) toast(error.message || '清空失败', 'error');
  }
}

function bindEvents() {
  $('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('login-button');
    const message = $('login-message');
    message.hidden = true;
    setButtonBusy(button, true, '正在验证...');
    try {
      await apiJson('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ password: $('admin-password').value })
      });
      $('admin-password').value = '';
      showDashboard();
      await loadEntries();
    } catch (error) {
      message.textContent = error.message || '登录失败，请稍后再试。';
      message.hidden = false;
    } finally {
      setButtonBusy(button, false);
    }
  });

  $('logout-button').addEventListener('click', async () => {
    try {
      await apiJson('/api/admin/logout', { method: 'POST' });
    } catch {
      // A local logout still hides the dashboard if the server is unavailable.
    }
    showLogin();
  });

  document.querySelectorAll('.admin-nav-item').forEach((button) => {
    button.addEventListener('click', () => switchView(button.dataset.view));
  });

  $('refresh-button').addEventListener('click', () => loadEntries());
  $('refresh-book-button').addEventListener('click', () => {
    state.arrangementSeed = createArrangementSeed();
    try {
      sessionStorage.setItem(ORDER_SEED_KEY, state.arrangementSeed);
    } catch {
      // The current page still gets a fresh draw when session storage is unavailable.
    }
    renderBook();
    toast('秩序册已重新随机编排');
  });
  $('print-button').addEventListener('click', () => window.print());
  $('filter-project').addEventListener('change', renderRoster);
  $('filter-grade').addEventListener('change', renderRoster);
  $('search-input').addEventListener('input', renderRoster);
  $('reset-filter-button').addEventListener('click', () => {
    $('filter-project').value = '';
    $('filter-grade').value = '';
    $('search-input').value = '';
    renderRoster();
  });

  $('roster-table').addEventListener('click', (event) => {
    const button = event.target.closest('[data-delete-id]');
    if (!button) return;
    deleteEntry(button.dataset.deleteId, button.dataset.deleteName);
  });

  $('import-button').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async (event) => {
    const [file] = event.target.files;
    if (file) await importFile(file);
    event.target.value = '';
  });
  $('clear-button').addEventListener('click', clearAllEntries);
}

async function initialize() {
  try {
    state.catalog = await apiJson('/api/catalog');
    state.catalog.projects.forEach((project) => {
      project.distanceByGrade = {};
      for (const grade of project.grades) {
        project.distanceByGrade[grade] = project.key === 'run'
          ? (grade <= 2 ? '300米' : (grade <= 4 ? '600米' : '900米'))
          : '';
      }
    });
    state.projects = Object.fromEntries(
      state.catalog.projects.map((project) => [project.key, project])
    );
    renderFilters();
    bindEvents();

    const session = await apiJson('/api/admin/session');
    if (session.authenticated) {
      showDashboard();
      await loadEntries();
    } else {
      showLogin();
    }
  } catch {
    showLogin('后台暂时无法连接，请稍后刷新页面。');
  }
}

initialize();
