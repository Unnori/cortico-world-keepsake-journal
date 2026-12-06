import type { Moment, MomentSticker } from '../model.ts';
import { fmtUi } from './i18n.ts';
import type { PhosphorIconId } from './phosphor-data.ts';

/**
 * Calendar day-cell category stamps & moment sticker mapping.
 *
 * Every icon resolves to a unified official Phosphor Icons Duotone asset stored locally
 * under `assets/icons/phosphor/` (MIT License, see `ASSETS_LICENSE.md`) and compiled into
 * `src/ui/phosphor-data.ts`. Deduplicated strictly by category/stamp per day (never per
 * event count) and completely hidden from the model prompt to save tokens.
 */
export type CalendarMarkKind =
  | 'birthday'
  | 'anniversary'
  | 'countdown'
  | 'exam'
  | 'travel'
  | 'coffee'
  | 'gift'
  | 'music'
  | 'health'
  | 'star'
  | 'event'
  | 'course'
  | 'todo';

export type MarkTone = 'sakura' | 'amber' | 'lavender' | 'sky' | 'mint';

export interface CalendarMarkSpec {
  kind: CalendarMarkKind;
  phosphor: PhosphorIconId;
  label: string;
  shortLabel: string;
  tone: MarkTone;
  count: number;
  tooltip: string;
}

export interface DayEntriesInput {
  moments: ReadonlyArray<{
    card: { kind: Moment['kind']; title: string; tag?: string; icon?: MomentSticker };
    reason?: string;
  }>;
  classes: ReadonlyArray<{ title: string }>;
  todos: ReadonlyArray<{ title: string; done?: boolean }>;
  fileTodos: ReadonlyArray<{ title: string; done?: boolean }>;
}

export interface MarkDef {
  phosphor: PhosphorIconId;
  label: string;
  shortLabel: string;
  tone: MarkTone;
}

export const CALENDAR_MARK_ORDER: readonly CalendarMarkKind[] = [
  'birthday',
  'anniversary',
  'exam',
  'countdown',
  'travel',
  'gift',
  'coffee',
  'music',
  'health',
  'star',
  'event',
  'course',
  'todo',
];

/** Bottom calendar legend displays the 6 primary everyday categories cleanly on one line. */
export const CALENDAR_LEGEND_KINDS: readonly CalendarMarkKind[] = [
  'birthday',
  'anniversary',
  'countdown',
  'event',
  'course',
  'todo',
];

/** Expandable secondary legend rows explaining optional moment stickers. */
export const CALENDAR_STICKER_LEGEND_KINDS: readonly CalendarMarkKind[] = [
  'exam',
  'travel',
  'coffee',
  'gift',
  'music',
  'health',
  'star',
];

export interface StickerOption {
  id: MomentSticker;
  label: string;
  phosphor: PhosphorIconId;
  tone: MarkTone;
}

export const MOMENT_STICKER_OPTIONS: readonly StickerOption[] = [
  { id: 'cake', label: '生日', phosphor: 'cake', tone: 'sakura' },
  { id: 'heart', label: '纪念', phosphor: 'heart', tone: 'sakura' },
  { id: 'hourglass', label: '倒数', phosphor: 'hourglass-medium', tone: 'amber' },
  { id: 'exam', label: '考试', phosphor: 'graduation-cap', tone: 'amber' },
  { id: 'travel', label: '旅行', phosphor: 'airplane-tilt', tone: 'sky' },
  { id: 'coffee', label: '约会', phosphor: 'coffee', tone: 'amber' },
  { id: 'gift', label: '礼物', phosphor: 'gift', tone: 'sakura' },
  { id: 'music', label: '演出', phosphor: 'music-notes', tone: 'lavender' },
  { id: 'health', label: '健康', phosphor: 'heartbeat', tone: 'mint' },
  { id: 'star', label: '目标', phosphor: 'star', tone: 'lavender' },
];

export const MARK_DEFS: Readonly<Record<CalendarMarkKind, MarkDef>> = {
  birthday: { phosphor: 'cake', label: '生日', shortLabel: '生日', tone: 'sakura' },
  anniversary: { phosphor: 'heart', label: '纪念日', shortLabel: '纪念', tone: 'sakura' },
  countdown: { phosphor: 'hourglass-medium', label: '倒计时', shortLabel: '倒数', tone: 'amber' },
  exam: { phosphor: 'graduation-cap', label: '考试', shortLabel: '考试', tone: 'amber' },
  travel: { phosphor: 'airplane-tilt', label: '旅行', shortLabel: '旅行', tone: 'sky' },
  coffee: { phosphor: 'coffee', label: '约会聚餐', shortLabel: '约会', tone: 'amber' },
  gift: { phosphor: 'gift', label: '礼物惊喜', shortLabel: '礼物', tone: 'sakura' },
  music: { phosphor: 'music-notes', label: '演出观影', shortLabel: '演出', tone: 'lavender' },
  health: { phosphor: 'heartbeat', label: '体检健康', shortLabel: '健康', tone: 'mint' },
  star: { phosphor: 'star', label: '重要目标', shortLabel: '目标', tone: 'lavender' },
  event: { phosphor: 'sparkle', label: '日程', shortLabel: '日程', tone: 'lavender' },
  course: { phosphor: 'book-open-text', label: '课程', shortLabel: '课程', tone: 'sky' },
  todo: { phosphor: 'check-square', label: '待办', shortLabel: '待办', tone: 'mint' },
};

export function getMarkDef(kind: CalendarMarkKind, dict?: Record<string, string>): MarkDef {
  const base = MARK_DEFS[kind];
  if (!dict) return base;
  return {
    ...base,
    label: dict[`ui.mark.${kind}`] ?? base.label,
    shortLabel: dict[`ui.mark.${kind}.short`] ?? base.shortLabel,
  };
}

export function getStickerLabel(opt: StickerOption, dict?: Record<string, string>): string {
  return dict?.[`ui.sticker.${opt.id}`] ?? opt.label;
}

const BIRTHDAY_RE = /生日|birthday|\bbday\b|诞辰|生辰|寿辰|🎂/i;

export function isBirthdayMoment(card: { title: string; tag?: string; icon?: MomentSticker; isBirthday?: boolean }): boolean {
  if (card.isBirthday) return true;
  if (card.icon === 'cake') return true;
  return BIRTHDAY_RE.test(card.title) || (Boolean(card.tag) && BIRTHDAY_RE.test(card.tag!));
}

export function resolveMomentMarkKind(
  card: { kind: Moment['kind']; title: string; tag?: string; icon?: MomentSticker; isBirthday?: boolean },
): CalendarMarkKind {
  if (card.isBirthday) return 'birthday';
  if (card.icon) {
    if (card.icon === 'cake') return 'birthday';
    if (card.icon === 'heart') return 'anniversary';
    if (card.icon === 'hourglass') return 'countdown';
    return card.icon;
  }
  if (isBirthdayMoment(card)) return 'birthday';
  if (card.kind === 'anniversary') return 'anniversary';
  if (card.kind === 'countdown') return 'countdown';
  return 'event';
}

function summarizeTitles(titles: readonly string[], label: string, dict?: Record<string, string>): string {
  if (!titles.length) return label;
  const sep = dict?.['ui.cal.listSep'] ?? '、';
  const preview = titles.slice(0, 2).join(sep);
  if (titles.length > 2) {
    return dict?.['ui.mark.tooltipItemsMore']
      ? fmtUi(dict['ui.mark.tooltipItemsMore'], { label, count: titles.length, preview })
      : `${label} · ${titles.length} 项（${preview}等）`;
  }
  return dict?.['ui.mark.tooltipItems']
    ? fmtUi(dict['ui.mark.tooltipItems'], { label, preview })
    : `${label} · ${preview}`;
}

/**
 * Resolves deduplicated category marks for a single calendar day.
 * Guarantees at most ONE stamp per category regardless of how many classes/todos/events occur.
 */
export function resolveDayMarks(entries: DayEntriesInput, dict?: Record<string, string>): CalendarMarkSpec[] {
  const buckets = new Map<CalendarMarkKind, string[]>();
  const push = (kind: CalendarMarkKind, title: string) => {
    let arr = buckets.get(kind);
    if (!arr) {
      arr = [];
      buckets.set(kind, arr);
    }
    arr.push(title);
  };

  for (const item of entries.moments) {
    push(resolveMomentMarkKind(item.card), item.card.title);
  }

  for (const cls of entries.classes) {
    push('course', cls.title);
  }

  for (const t of entries.todos) {
    push('todo', t.title);
  }
  for (const ft of entries.fileTodos) {
    push('todo', ft.title);
  }

  const sep = dict?.['ui.cal.listSep'] ?? '、';
  const result: CalendarMarkSpec[] = [];
  for (const kind of CALENDAR_MARK_ORDER) {
    const titles = buckets.get(kind);
    if (!titles || !titles.length) continue;
    const def = getMarkDef(kind, dict);
    let tooltip: string;
    if (kind === 'course') {
      const preview = titles.slice(0, 2).join(sep);
      if (titles.length > 2) {
        tooltip = dict?.['ui.mark.tooltipCourseMore']
          ? fmtUi(dict['ui.mark.tooltipCourseMore'], { label: def.label, count: titles.length, preview })
          : `${def.label} · ${titles.length} 节（${preview}等）`;
      } else {
        tooltip = dict?.['ui.mark.tooltipCourse']
          ? fmtUi(dict['ui.mark.tooltipCourse'], { label: def.label, count: titles.length, preview })
          : `${def.label} · ${titles.length} 节（${preview}）`;
      }
    } else {
      tooltip = summarizeTitles(titles, def.label, dict);
    }
    result.push({
      kind,
      phosphor: def.phosphor,
      label: def.label,
      shortLabel: def.shortLabel,
      tone: def.tone,
      count: titles.length,
      tooltip,
    });
  }
  return result;
}
