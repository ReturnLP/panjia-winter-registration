export const PROJECT_ORDER = ['run', 'single', 'long', 'double'];

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

export function classLabel(entry) {
  return `${entry.gradeName || ''}${entry.classNo}班`;
}

export function extraLabel(entry) {
  return entry.role || (entry.pairNo ? `第${entry.pairNo}组` : '—');
}

export function formatDateTime(value) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value));
}

export async function apiJson(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers
    }
  });

  let payload = {};
  try {
    payload = await response.json();
  } catch {
    // Keep a useful fallback when a gateway returns a non-JSON error page.
  }

  if (!response.ok) {
    const error = new Error(payload.error || `请求失败（${response.status}）`);
    error.status = response.status;
    error.code = payload.code;
    throw error;
  }
  return payload;
}
