/**
 * 浏览器端零 Node 依赖多语言工具：内置 src/locales/{zh,en}.json 基线，
 * 并叠加服务端经 5 道护栏清洗透传的 localeOverlay。
 */
import enLocale from '../locales/en.json' with { type: 'json' };
import zhLocale from '../locales/zh.json' with { type: 'json' };
import type { TodoRepeat } from '../model.ts';

export type UiLocaleKey = keyof typeof zhLocale;

export function isZhLanguage(language: string | undefined): boolean {
  return (language ?? 'zh').trim().toLowerCase().startsWith('zh');
}

export function pickBrowserLocale(language: string, overlay?: Record<string, string>): Record<string, string> {
  const base: Record<string, string> = isZhLanguage(language) ? { ...zhLocale } : { ...enLocale };
  if (overlay) {
    for (const [k, v] of Object.entries(overlay)) {
      if (typeof v === 'string' && v.length > 0) base[k] = v;
    }
  }
  return base;
}

export function fmtUi(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (raw, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : raw,
  );
}

export function formatTodoRepeatLabel(
  repeat: Pick<TodoRepeat, 'unit' | 'interval'>,
  dict: Record<string, string>,
): string {
  const n = Math.max(1, repeat.interval || 1);
  if (n === 1) return dict[`ui.todo.repeat.${repeat.unit}`];
  const key = repeat.unit === 'daily'
    ? 'ui.todo.repeat.everyDays'
    : repeat.unit === 'weekly'
      ? 'ui.todo.repeat.everyWeeks'
      : 'ui.todo.repeat.everyMonths';
  return fmtUi(dict[key], { n });
}
