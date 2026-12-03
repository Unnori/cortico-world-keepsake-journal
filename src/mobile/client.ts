import { mountKeepsakeJournal } from '../ui/app.ts';
import { fmtUi, isZhLanguage, pickBrowserLocale } from '../ui/i18n.ts';
import type { CalendarMonthPayload, JournalAdapter, JournalSnapshot, SyncStatusView } from '../ui/types.ts';
import type { HolidayStatus } from '../holidays.ts';
import './style.css';

const controller = new AbortController();

const browserLang = (() => {
  try {
    const param = new URLSearchParams(window.location.search).get('lang')?.trim();
    if (param) return param;
  } catch { /* ignore */ }
  return navigator.language || 'zh';
})();

const dict = pickBrowserLocale(browserLang);
document.documentElement.lang = isZhLanguage(browserLang) ? 'zh-CN' : 'en';
document.title = dict['ui.brand'];

async function request<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    signal: controller.signal,
    headers: data === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(response.status === 401
      ? dict['ui.mobile.tokenExpired']
      : result.error || dict['ui.mobile.requestFailed']);
  }
  return result as T;
}

let toastTimer: number | undefined;
function showToast(message: string, tone: 'ok' | 'bad' = 'ok') {
  const existing = document.querySelector('.mtj-toast');
  existing?.remove();
  const node = document.createElement('div');
  node.className = tone === 'bad' ? 'mtj-toast bad' : 'mtj-toast';
  node.setAttribute('role', 'status');
  node.textContent = message;
  document.body.append(node);
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => node.remove(), 3200);
}

function showConfirm(title: string, body: string, danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'mtj-backdrop';
    const box = document.createElement('div');
    box.className = 'mtj-modal';
    box.style.maxWidth = '380px';
    const head = document.createElement('div');
    head.className = 'mtj-modal-head';
    const h = document.createElement('h3');
    h.className = 'mtj-modal-title';
    h.textContent = title;
    head.append(h);
    const p = document.createElement('p');
    p.className = 'mtj-sync-desc';
    p.textContent = body;
    const foot = document.createElement('div');
    foot.className = 'mtj-modal-foot';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'mtj-btn soft';
    cancel.textContent = dict['ui.btn.cancel'];
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = danger ? 'mtj-btn danger' : 'mtj-btn primary';
    ok.textContent = danger ? dict['ui.btn.confirm'] : dict['ui.btn.ok'];
    const finish = (val: boolean) => { backdrop.remove(); resolve(val); };
    cancel.addEventListener('click', () => finish(false));
    ok.addEventListener('click', () => finish(true));
    backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) finish(false); });
    foot.append(cancel, ok);
    box.append(head, p, foot);
    backdrop.append(box);
    const host = document.querySelector('.mtj-root') ?? document.body;
    host.append(backdrop);
  });
}

function mapMutateToHttp(method: string, args: Record<string, unknown>): [string, string, Record<string, unknown>] {
  const id = typeof args.id === 'string' ? encodeURIComponent(args.id) : '';
  const body = { ...args };
  delete body.id;
  switch (method) {
    case 'moment_add': return ['/api/moments', 'POST', body];
    case 'moment_update': return [`/api/moments/${id}`, 'PATCH', body];
    case 'moment_delete': return [`/api/moments/${id}`, 'DELETE', body];
    case 'todo_add': return ['/api/todos', 'POST', body];
    case 'todo_update': return [`/api/todos/${id}`, 'PATCH', body];
    case 'todo_toggle': return [`/api/todos/${id}/toggle`, 'POST', body];
    case 'todo_delete': return [`/api/todos/${id}`, 'DELETE', body];
    case 'timetable_term_set': return ['/api/timetable/term', 'POST', body];
    case 'timetable_bulk_upsert': return ['/api/timetable/bulk', 'POST', body];
    case 'timetable_course_delete': return [`/api/timetable/courses/${id}`, 'DELETE', body];
    case 'timetable_override_set':
      return args.action === 'delete'
        ? [`/api/timetable/overrides/${id}`, 'DELETE', {}]
        : ['/api/timetable/overrides', 'POST', args];
    default: throw new Error(fmtUi(dict['ui.mobile.unsupportedOp'], { method }));
  }
}

let theme: 'light' | 'dark' = (() => {
  const saved = localStorage.getItem('mtj-theme');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
})();

const adapter: JournalAdapter = {
  mode: 'mobile',
  language: browserLang,
  signal: controller.signal,
  getTheme: () => theme,
  setTheme: (next) => {
    theme = next;
    try { localStorage.setItem('mtj-theme', next); } catch { /* ignore */ }
  },
  getMemo: <T,>(key: string, fallback: T): T => {
    try {
      const raw = localStorage.getItem('mtj-memo:' + key);
      return raw === null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  },
  setMemo: (key: string, value: unknown) => {
    try { localStorage.setItem('mtj-memo:' + key, JSON.stringify(value)); } catch { /* ignore */ }
  },
  loadCoverUrl: async (rev: string) => (rev ? `/api/cover?v=${encodeURIComponent(rev)}` : null),
  loadFontBuffer: async (rev: string) => {
    if (!rev) return null;
    try {
      const res = await fetch(`/api/font?v=${encodeURIComponent(rev)}`, {
        credentials: 'same-origin',
        signal: controller.signal,
      });
      if (!res.ok) return null;
      return await res.arrayBuffer();
    } catch {
      return null;
    }
  },
  getState: () => request<JournalSnapshot>(`/api/journal?lang=${encodeURIComponent(browserLang)}`),
  getCalendar: (year, month) => request<CalendarMonthPayload>(`/api/calendar?year=${year}&month=${month}&lang=${encodeURIComponent(browserLang)}`),
  mutate: (method, args) => {
    const [url, httpMethod, payload] = mapMutateToHttp(method, args);
    return request(url, httpMethod, payload);
  },
  syncNow: () => request<SyncStatusView & { pulled?: number; pushed?: number; conflicts?: number; message?: string }>(`/api/sync?lang=${encodeURIComponent(browserLang)}`, 'POST', {}),
  refreshHolidays: (year) => request<HolidayStatus>('/api/holidays/refresh', 'POST', year === undefined ? {} : { year }),
  resolveConflict: (id, choice) => request(`/api/conflicts/${encodeURIComponent(id)}/resolve`, 'POST', { choice }),
  toast: showToast,
  confirm: showConfirm,
  copyText: async (text, okMessage = dict['ui.copy.ok']) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(okMessage, 'ok');
    } catch {
      showToast(dict['ui.copy.failed'], 'bad');
    }
  },
  scheduleRefresh: (fn, ms) => {
    window.setInterval(fn, ms);
  },
};

const appEl = document.getElementById('app');
if (appEl) mountKeepsakeJournal(appEl, adapter);
