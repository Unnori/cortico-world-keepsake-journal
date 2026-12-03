import { addYears, clampDate, localDateTimeToUtc, lunarOccurrences } from './date-calc.ts';
import { lunarUid } from './model.ts';
import type { CivilDate, JournalState, LocalTime, Moment } from './model.ts';
import { formatMessage, ZH_LOCALE } from './strings.ts';
import { expandTermOccurrences } from './timetable.ts';

export interface IcsLabels {
  calName: string;
  timetableCalName: string;
  teacher: string;
  slotSingle: string;
  slotRange: string;
  overrideNote: string;
  prefixExtra: string;
  prefixModified: string;
  lunarSuffix: string;
}

export function icsLabelsFromDict(dict: Readonly<Record<string, string>>): IcsLabels {
  return {
    calName: dict['ics.calName'] ?? ZH_LOCALE['ics.calName'],
    timetableCalName: dict['ics.timetableCalName'] ?? ZH_LOCALE['ics.timetableCalName'],
    teacher: dict['ics.teacher'] ?? ZH_LOCALE['ics.teacher'],
    slotSingle: dict['ics.slotSingle'] ?? ZH_LOCALE['ics.slotSingle'],
    slotRange: dict['ics.slotRange'] ?? ZH_LOCALE['ics.slotRange'],
    overrideNote: dict['ics.overrideNote'] ?? ZH_LOCALE['ics.overrideNote'],
    prefixExtra: dict['ics.prefixExtra'] ?? ZH_LOCALE['ics.prefixExtra'],
    prefixModified: dict['ics.prefixModified'] ?? ZH_LOCALE['ics.prefixModified'],
    lunarSuffix: dict['ics.lunarSuffix'] ?? ZH_LOCALE['ics.lunarSuffix'],
  };
}

const DEFAULT_ICS_LABELS: IcsLabels = icsLabelsFromDict(ZH_LOCALE);

export interface CalendarEvent {
  id: string;
  uid: string;
  date: CivilDate;
  startTime?: LocalTime;
  endTime?: LocalTime;
  title: string;
  note: string;
  location?: string;
  revision: number;
  updatedAt: string;
  rule?: string;
  dates?: CivilDate[];
  leadDays?: number[];
  alarmMinutesBefore?: number;
  expanded?: boolean;
}

export function escapeText(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
}

function fold(line: string): string {
  let length = 0;
  let result = '';
  for (const character of line) {
    const bytes = Buffer.byteLength(character);
    if (length + bytes > 75) {
      result += '\r\n ';
      length = 1;
    }
    result += character;
    length += bytes;
  }
  return result;
}

const dateValue = (date: CivilDate) => date.replaceAll('-', '');
const utcStamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

export function gregorianRule(moment: Moment): string {
  const month = Number(moment.date.slice(5, 7));
  const yearly = moment.kind === 'anniversary' || moment.frequency === 'yearly';
  const day = moment.anchorDay;
  const monthDays = Array.from({ length: day >= 29 ? day - 27 : 1 }, (_, i) => day >= 29 ? 28 + i : day);
  return (yearly ? 'FREQ=YEARLY;BYMONTH=' + month : 'FREQ=MONTHLY' +
    (moment.frequency === 'quarterly' ? ';INTERVAL=3' : '')) +
    ';BYMONTHDAY=' + monthDays.join(',') + (day >= 29 ? ';BYSETPOS=-1' : '');
}

export function timetableCalendarEvents(
  state: Readonly<JournalState>,
  labels: IcsLabels = DEFAULT_ICS_LABELS,
): CalendarEvent[] {
  const occurrences = expandTermOccurrences(state.timetable);
  const stamp = state.timetable.term?.updatedAt ?? new Date(0).toISOString();
  const events: CalendarEvent[] = [];
  for (const occ of occurrences) {
    const course = occ.courseId ? state.timetable.courses[occ.courseId] : undefined;
    const detailLines: string[] = [];
    if (occ.teacher) detailLines.push(formatMessage(labels.teacher, { teacher: occ.teacher }));
    if (occ.startSlot !== undefined) {
      detailLines.push(occ.endSlot && occ.endSlot !== occ.startSlot
        ? formatMessage(labels.slotRange, { start: occ.startSlot, end: occ.endSlot })
        : formatMessage(labels.slotSingle, { slot: occ.startSlot }));
    }
    if (occ.overrideNote) detailLines.push(formatMessage(labels.overrideNote, { note: occ.overrideNote }));
    if (occ.note && occ.note !== occ.overrideNote) detailLines.push(occ.note);
    const prefix = occ.isExtra ? labels.prefixExtra : occ.isModified ? labels.prefixModified : '';
    events.push({
      id: occ.courseId ?? occ.overrideId ?? occ.uid,
      uid: occ.uid,
      date: occ.date,
      startTime: occ.startTime,
      endTime: occ.endTime,
      title: prefix + occ.title,
      location: occ.location || undefined,
      note: detailLines.join('\n'),
      revision: course?.revision ?? 0,
      updatedAt: course?.updatedAt ?? stamp,
      alarmMinutesBefore: occ.startTime ? 15 : undefined,
      expanded: true,
    });
  }
  return events;
}

export function calendarEvents(
  state: Readonly<JournalState>,
  today: CivilDate,
  expand: boolean,
  options: { includeFileTodos?: boolean; includeTimetable?: boolean; labels?: IcsLabels } = {},
): CalendarEvent[] {
  const labels = options.labels ?? DEFAULT_ICS_LABELS;
  const events: CalendarEvent[] = [];
  const hidden = new Set(state.hiddenRemote);
  const horizon = addYears(today, 2);
  const push = (event: CalendarEvent) => {
    if (!hidden.has(event.uid)) events.push(event);
  };
  for (const moment of Object.values(state.moments)) {
    if (moment.archived) continue;
    const [year, month] = moment.date.split('-').map(Number);
    const base = { ...moment, uid: 'kj-m-' + moment.id + '@keepsake-journal', date: clampDate(year, month, moment.anchorDay) };
    if (moment.kind === 'countdown' || moment.kind === 'event') {
      push({ ...base, date: moment.date });
      continue;
    }
    const lunarRecurring = moment.kind === 'recurring' && moment.lunar;
    if (!lunarRecurring) push({ ...base, rule: gregorianRule(moment) });
    if (!moment.lunar) continue;
    const dates = lunarOccurrences(moment, today, horizon);
    if (!dates.length) continue;
    const lunar = { ...base, title: moment.title + labels.lunarSuffix, expanded: true };
    if (expand) {
      for (const date of dates) push({ ...lunar, date, uid: lunarUid(moment.id, date) });
    } else {
      const visible = dates.filter((date) => !hidden.has(lunarUid(moment.id, date)));
      if (visible.length) push({ ...lunar, uid: 'kj-l-' + moment.id + '@keepsake-journal', date: visible[0], dates: visible.slice(1) });
    }
  }
  for (const todo of Object.values(state.todos)) {
    if (todo.done || !todo.dueDate) continue;
    push({ ...todo, uid: 'kj-t-' + todo.id + '@keepsake-journal', date: todo.dueDate });
  }
  if (options.includeFileTodos) {
    for (const entry of Object.values(state.fileTodos)) {
      if (entry.status !== 'active' || entry.done || !entry.dueDate) continue;
      push({
        id: entry.id,
        uid: 'kj-f-' + entry.id + '@keepsake-journal',
        date: entry.dueDate,
        title: entry.title,
        note: entry.detail,
        revision: 0,
        updatedAt: entry.updatedAt,
      });
    }
  }
  if (options.includeTimetable) {
    for (const event of timetableCalendarEvents(state, labels)) push(event);
  }
  return events;
}

export function renderCalendar(events: CalendarEvent[], timezone = 'UTC', calendarName = '拾光手账'): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Cortico//Keepsake Journal//EN',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:' + escapeText(calendarName),
  ];
  for (const event of events) {
    const timestamp = event.updatedAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    lines.push('BEGIN:VEVENT', 'UID:' + escapeText(event.uid), 'DTSTAMP:' + timestamp,
      'LAST-MODIFIED:' + timestamp, 'SEQUENCE:' + event.revision);
    if (event.startTime) {
      const startUtc = localDateTimeToUtc(event.date, event.startTime, timezone);
      const endUtc = event.endTime
        ? localDateTimeToUtc(event.date, event.endTime, timezone)
        : new Date(startUtc.getTime() + 60 * 60_000);
      lines.push('DTSTART:' + utcStamp(startUtc), 'DTEND:' + utcStamp(endUtc));
    } else {
      lines.push('DTSTART;VALUE=DATE:' + dateValue(event.date));
    }
    lines.push('SUMMARY:' + escapeText(event.title));
    if (event.location) lines.push('LOCATION:' + escapeText(event.location));
    if (event.note) lines.push('DESCRIPTION:' + escapeText(event.note));
    if (event.rule) lines.push('RRULE:' + event.rule);
    if (event.dates?.length) lines.push('RDATE;VALUE=DATE:' + event.dates.map(dateValue).join(','));
    for (const day of event.leadDays ?? []) {
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + escapeText(event.title),
        'TRIGGER:' + (day === 0 ? 'PT0S' : '-P' + day + 'D'), 'END:VALARM');
    }
    if (event.alarmMinutesBefore !== undefined && event.alarmMinutesBefore > 0) {
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + escapeText(event.title),
        'TRIGGER:-PT' + event.alarmMinutesBefore + 'M', 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
