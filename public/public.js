import { apiJson, PROJECT_ORDER } from './common.js';

const $ = (id) => document.getElementById(id);
let catalog = null;
let projects = {};
let quotaController = null;

function setMessage(message, type = 'error') {
  const box = $('form-message');
  box.textContent = message;
  box.className = `notice notice-${type}`;
  box.hidden = !message;
}

function project() {
  return projects[$('f-project').value];
}

function fillClassOptions() {
  const grade = Number($('f-grade').value);
  const count = catalog.classCounts[grade] || 6;
  $('f-class').innerHTML = Array.from(
    { length: count },
    (_, index) => `<option value="${index + 1}">${index + 1}班</option>`
  ).join('');
}

function fillGradeOptions() {
  const selectedProject = project();
  $('f-grade').innerHTML = selectedProject.grades
    .map((grade) => `<option value="${grade}">${catalog.gradeNames[grade - 1]}</option>`)
    .join('');
  fillClassOptions();
}

function syncFormFields() {
  const selectedProject = project();

  $('box-gender').hidden = !selectedProject.genderRequired;
  $('f-gender').required = selectedProject.genderRequired;
  if (!selectedProject.genderRequired) $('f-gender').value = '';

  $('box-role').hidden = !selectedProject.roles;
  if (selectedProject.roles) {
    $('f-role').innerHTML = selectedProject.roles
      .map((role) => `<option value="${role}">${role}</option>`)
      .join('');
  } else {
    $('f-role').innerHTML = '';
  }

  $('box-pair').hidden = !selectedProject.pairs;
  if (selectedProject.pairs) {
    $('f-pair').innerHTML = Array.from(
      { length: selectedProject.pairs },
      (_, index) => `<option value="${index + 1}">第${index + 1}组</option>`
    ).join('');
  } else {
    $('f-pair').innerHTML = '';
  }

  updateQuotaHint();
}

function syncProject() {
  fillGradeOptions();
  syncFormFields();
}

async function updateQuotaHint() {
  const selectedProject = project();
  if (!selectedProject || !$('f-grade').value || !$('f-class').value) return;

  quotaController?.abort();
  quotaController = new AbortController();
  const params = new URLSearchParams({
    project: selectedProject.key,
    grade: $('f-grade').value,
    classNo: $('f-class').value
  });

  $('quota-hint').textContent = '正在读取本班报名情况...';
  try {
    const data = await apiJson(`/api/quota?${params}`, {
      signal: quotaController.signal
    });
    const summary = data.summary;
    let message;

    if (selectedProject.quota.male !== undefined) {
      message = `本班已报：男 ${summary.male}/${selectedProject.quota.male} 人，女 ${summary.female}/${selectedProject.quota.female} 人`;
    } else {
      message = `本班已报：${summary.total}/${selectedProject.quota.total} 人`;
      if (selectedProject.roles) {
        const role = $('f-role').value || selectedProject.roles[0];
        const roleLimit = role === '摇绳' ? 2 : 10;
        message += `；${role} ${summary.roles[role] || 0}/${roleLimit} 人`;
      }
      if (selectedProject.pairs && $('f-pair').value) {
        const pair = $('f-pair').value;
        message += `；第${pair}组 ${summary.pairs[pair] || 0}/${selectedProject.pairSize} 人`;
      }
    }

    $('quota-hint').textContent = message;
  } catch (error) {
    if (error.name !== 'AbortError') {
      $('quota-hint').textContent = '暂时无法读取报名人数，提交时仍会由后台校验';
    }
  }
}

function renderRules() {
  const container = $('project-rules');
  container.innerHTML = PROJECT_ORDER.map((key) => {
    const selectedProject = projects[key];
    const quota = selectedProject.quota.male !== undefined
      ? `每班限报 ${selectedProject.quota.male} 男 ${selectedProject.quota.female} 女`
      : `每班限报 ${selectedProject.quota.total} 人`;
    const range = selectedProject.grades.length === 6
      ? '一至六年级'
      : (selectedProject.grades[0] === 3 ? '三至六年级' : '一至二年级');
    return `
      <article class="rule-item">
        <div class="rule-number">${String(PROJECT_ORDER.indexOf(key) + 1).padStart(2, '0')}</div>
        <div>
          <h3>${selectedProject.name}</h3>
          <p>${selectedProject.venue} · ${quota}</p>
          <p class="rule-range">${range}</p>
        </div>
      </article>
    `;
  }).join('');
}

function setSubmitting(isSubmitting) {
  $('submit-button').disabled = isSubmitting;
  $('submit-button').textContent = isSubmitting ? '正在提交...' : '提交报名';
}

function resetForm() {
  $('signup-form').reset();
  syncProject();
}

async function submitRegistration(event) {
  event.preventDefault();
  setMessage('');

  const form = $('signup-form');
  if (!form.checkValidity()) {
    form.reportValidity();
    return;
  }

  const selectedProject = project();
  const grade = Number($('f-grade').value);
  const classNo = Number($('f-class').value);
  const name = $('f-name').value.trim();
  const payload = {
    project: selectedProject.key,
    grade,
    classNo,
    name,
    gender: selectedProject.genderRequired ? $('f-gender').value : '',
    role: selectedProject.roles ? $('f-role').value : '',
    pairNo: selectedProject.pairs ? Number($('f-pair').value) : null
  };

  setSubmitting(true);
  try {
    await apiJson('/api/registrations', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    const gradeName = catalog.gradeNames[grade - 1];
    setMessage(
      `报名成功：${gradeName}${classNo}班 ${name} · ${selectedProject.name}`,
      'success'
    );
    resetForm();
    $('form-message').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (error) {
    setMessage(error.message || '提交失败，请稍后再试');
  } finally {
    setSubmitting(false);
  }
}

function bindEvents() {
  $('f-project').addEventListener('change', syncProject);
  $('f-grade').addEventListener('change', () => {
    fillClassOptions();
    updateQuotaHint();
  });
  $('f-class').addEventListener('change', updateQuotaHint);
  $('f-gender').addEventListener('change', updateQuotaHint);
  $('f-role').addEventListener('change', updateQuotaHint);
  $('f-pair').addEventListener('change', updateQuotaHint);
  $('signup-form').addEventListener('reset', () => setTimeout(syncProject, 0));
  $('signup-form').addEventListener('submit', submitRegistration);
}

async function initialize() {
  try {
    catalog = await apiJson('/api/catalog');
    projects = Object.fromEntries(catalog.projects.map((item) => [item.key, item]));
    $('f-project').innerHTML = catalog.projects
      .map((item) => `<option value="${item.key}">${item.name}</option>`)
      .join('');
    syncProject();
    renderRules();
    bindEvents();
  } catch {
    setMessage('报名系统暂时无法连接，请刷新页面后重试。');
    $('submit-button').disabled = true;
  }
}

initialize();
