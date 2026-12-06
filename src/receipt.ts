import { formatTodoRepeatShorthand } from './date-calc.ts';
import type {
  Course,
  FileTodoEntry,
  LunarAnchor,
  Moment,
  ScheduleProfile,
  TermConfig,
  TimetableOverride,
  Todo,
} from './model.ts';
import type { MomentView, UnifiedTodoView } from './store.ts';
import { formatWeeksCompact } from './timetable.ts';
import type { ResolvedClassOccurrence, SessionOverlap, TermDateStatus } from './timetable.ts';

const MAX_RECEIPT_CHARS = 5800;

function formatLunarShort(lunar?: LunarAnchor): string | undefined {
  if (!lunar) return undefined;
  return `${lunar.leap ? '闰' : ''}${lunar.month}月${lunar.day}日`;
}

function formatTimeRange(startTime?: string, endTime?: string): string | undefined {
  if (!startTime) return undefined;
  return endTime && endTime !== startTime ? `${startTime}-${endTime}` : startTime;
}

function formatSlotsRange(startSlot?: number, endSlot?: number): string | undefined {
  if (startSlot === undefined) return undefined;
  return endSlot !== undefined && endSlot !== startSlot ? `${startSlot}-${endSlot}` : String(startSlot);
}

function formatSlotsCompact(profile?: ScheduleProfile): string | undefined {
  if (!profile?.slots?.length) return undefined;
  return profile.slots.map((s) => `${s.index}:${s.startTime}-${s.endTime}`).join(',');
}

function formatTermStatusCompact(ts?: TermDateStatus): { week?: string; term?: string } {
  if (!ts) return {};
  if (ts.status === 'in_term' && ts.week !== null && ts.totalWeeks) {
    return { week: `${ts.week}/${ts.totalWeeks}` };
  }
  if (ts.status === 'before_term') {
    return { term: `未开学(距第1周${ts.daysUntilStart ?? 0}天)` };
  }
  if (ts.status === 'after_term') return { term: '已结课' };
  return { term: '未配置学期' };
}

function compactMomentView(m: MomentView): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: m.id,
    kind: m.kind,
    date: m.date,
    title: m.title,
  };
  const time = formatTimeRange(m.startTime, m.endTime);
  if (time) out.time = time;
  if (m.timing?.label) out.label = m.timing.label;
  if (m.timing?.date && m.timing.date !== m.date) out.nextDate = m.timing.date;
  if (m.frequency) out.frequency = m.frequency;
  const lunar = formatLunarShort(m.lunar);
  if (lunar) out.lunar = lunar;
  if (m.isBirthday) out.isBirthday = true;
  if (m.birthYear !== undefined) out.birthYear = m.birthYear;
  if (m.birthdayAge !== undefined) out.age = m.birthdayAge;
  if (m.milestoneDays?.length) out.milestoneDays = m.milestoneDays;
  if (m.tag) out.tag = m.tag;
  if (m.pinned) out.pinned = true;
  if (m.archived) out.archived = true;
  if (m.progress && m.progress.total > 0) {
    out.progress = `${m.progress.completed}/${m.progress.total}`;
  }
  if (m.timing?.milestones?.length) {
    out.milestones = m.timing.milestones.slice(0, 3).map((ms) => `${ms.label} ${ms.date}`);
  }
  if (m.note) out.note = m.note;
  return out;
}

function compactMomentRecord(m: Moment, sync?: string): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: m.id,
    kind: m.kind,
    date: m.date,
    title: m.title,
  };
  const time = formatTimeRange(m.startTime, m.endTime);
  if (time) out.time = time;
  if (m.frequency) out.frequency = m.frequency;
  const lunar = formatLunarShort(m.lunar);
  if (lunar) out.lunar = lunar;
  if (m.isBirthday) out.isBirthday = true;
  if (m.birthYear !== undefined) out.birthYear = m.birthYear;
  if (m.milestoneDays?.length) out.milestoneDays = m.milestoneDays;
  if (m.tag) out.tag = m.tag;
  if (m.pinned) out.pinned = true;
  if (m.archived) out.archived = true;
  if (m.note) out.note = m.note;
  if (sync && sync !== 'local') out.sync = sync;
  return out;
}

function compactTodoView(t: UnifiedTodoView): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: t.id,
    title: t.title,
  };
  if (t.done) out.done = true;
  if ((t.done || (t.repeat && (t.completedCount ?? 0) > 0)) && t.doneAt) {
    out.doneAt = t.doneAt.slice(0, 10);
  }
  if (t.priority && t.priority !== 'normal') out.priority = t.priority;
  if (t.dueDate) out.dueDate = t.dueDate;
  if (t.repeat) {
    out.repeat = formatTodoRepeatShorthand(t.repeat);
    if (t.repeat.anchor === 'completed') out.repeatAnchor = 'completed';
  }
  if (t.completedCount) out.completedCount = t.completedCount;
  if (t.linkedMomentId) out.linkedMomentId = t.linkedMomentId;
  if (t.linkedCourseId) out.linkedCourseId = t.linkedCourseId;
  if (t.source === 'file') out.source = 'file';
  if (t.status === 'removed_from_file') out.removed = true;
  if (t.note) out.note = t.note;
  return out;
}

function compactTodoRecord(
  record: Todo | FileTodoEntry,
  extra: {
    source?: string;
    fileWritten?: boolean;
    fileNote?: string;
    sync?: string;
    repeated?: boolean;
    completedDate?: string;
    nextDueDate?: string;
    rolledBack?: boolean;
  } = {},
): Record<string, unknown> {
  const note = 'note' in record ? record.note : record.detail;
  const out: Record<string, unknown> = {
    id: record.id,
    title: record.title,
    done: Boolean(record.done),
  };
  if (record.priority && record.priority !== 'normal') out.priority = record.priority;
  if (record.dueDate) out.dueDate = record.dueDate;
  if ('repeat' in record && record.repeat) {
    out.repeat = formatTodoRepeatShorthand(record.repeat);
    if (record.repeat.anchor === 'completed') out.repeatAnchor = 'completed';
  }
  if ('completedCount' in record && record.completedCount) out.completedCount = record.completedCount;
  if (extra.repeated) {
    if (extra.completedDate) out.completedDate = extra.completedDate;
    if (extra.nextDueDate) out.nextDueDate = extra.nextDueDate;
  }
  if (extra.rolledBack) out.rolledBack = true;
  if (record.linkedMomentId) out.linkedMomentId = record.linkedMomentId;
  if (record.linkedCourseId) out.linkedCourseId = record.linkedCourseId;
  if (note) out.note = note;
  if (extra.source === 'file') out.source = 'file';
  if (extra.fileWritten) out.fileWritten = true;
  if (extra.fileNote) out.fileNote = extra.fileNote;
  if (extra.sync && extra.sync !== 'local') out.sync = extra.sync;
  return out;
}

function compactClassItem(item: ResolvedClassOccurrence, isToday: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (item.courseId) out.courseId = item.courseId;
  if (item.overrideId) out.overrideId = item.overrideId;
  out.title = item.title;
  const time = formatTimeRange(item.startTime, item.endTime);
  if (time) out.time = time;
  const slots = formatSlotsRange(item.startSlot, item.endSlot);
  if (slots) out.slots = slots;
  if (item.location) out.loc = item.location;
  if (item.teacher) out.teacher = item.teacher;
  if (isToday && item.liveStatus && item.liveStatus !== 'upcoming') out.live = item.liveStatus;
  if (item.isModified) out.modified = true;
  if (item.isExtra) out.extra = true;
  if (item.isCancelled) out.cancelled = true;
  if (item.hasConflict) out.conflict = true;
  if (item.overrideNote) out.overrideNote = item.overrideNote;
  if (item.note && item.note !== item.overrideNote) out.note = item.note;
  return out;
}

function compactOverride(ov: TimetableOverride): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: ov.id,
    date: ov.date,
    kind: ov.kind,
  };
  if (ov.courseId) out.courseId = ov.courseId;
  if (ov.sessionId) out.sessionId = ov.sessionId;
  if (ov.title) out.title = ov.title;
  if (ov.location) out.loc = ov.location;
  if (ov.teacher) out.teacher = ov.teacher;
  const slots = formatSlotsRange(ov.startSlot, ov.endSlot);
  if (slots) out.slots = slots;
  const time = formatTimeRange(ov.startTime, ov.endTime);
  if (time) out.time = time;
  if (ov.followDayOfWeek !== undefined) out.followDow = ov.followDayOfWeek;
  if (ov.followWeek !== undefined) out.followWeek = ov.followWeek;
  if (ov.note) out.note = ov.note;
  return out;
}

function formatCourseSessionLine(s: {
  dayOfWeek: number;
  weeksLabel?: string;
  weeks?: number[];
  startSlot?: number;
  endSlot?: number;
  startTime?: string;
  endTime?: string;
  location?: string;
}): string {
  const slots = formatSlotsRange(s.startSlot, s.endSlot);
  const when = slots ? `${slots}节` : (formatTimeRange(s.startTime, s.endTime) ?? '');
  const weeks = s.weeksLabel || (s.weeks ? formatWeeksCompact(s.weeks) : '');
  return [`周${s.dayOfWeek}`, when, weeks, s.location || ''].filter(Boolean).join(' ');
}

function paginateEnvelope(
  items: unknown[],
  total: number,
  offset: number,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  if (!items.length && total === 0) {
    return { status: 'empty', ...extra };
  }
  const hasMore = offset + items.length < total;
  const out: Record<string, unknown> = { ...extra, items };
  if (offset > 0 || hasMore) {
    out.total = total;
    if (offset > 0) out.offset = offset;
    if (hasMore) out.nextOffset = offset + items.length;
  }
  return out;
}

function compactTimetableGet(raw: Record<string, unknown>): Record<string, unknown> {
  // 1. Single course detail (deep-dive channel)
  if ('course' in raw && raw.course && typeof raw.course === 'object') {
    const c = raw.course as Course;
    const out: Record<string, unknown> = {
      id: c.id,
      title: c.title,
    };
    if (c.teacher) out.teacher = c.teacher;
    if (c.credits !== undefined) out.credits = c.credits;
    if (c.archived) out.archived = true;
    if (c.note) out.note = c.note;
    out.sessions = c.sessions.map((s) => {
      const sOut: Record<string, unknown> = { id: s.id, dow: s.dayOfWeek };
      const slots = formatSlotsRange(s.startSlot, s.endSlot);
      if (slots) sOut.slots = slots;
      const time = formatTimeRange(s.startTime, s.endTime);
      if (time) sOut.time = time;
      sOut.weeks = formatWeeksCompact(s.weeks);
      if (s.location) sOut.loc = s.location;
      if (s.teacher) sOut.teacher = s.teacher;
      if (s.note) sOut.note = s.note;
      return sOut;
    });
    const linked = Array.isArray(raw.linkedTodos) ? raw.linkedTodos as Array<Record<string, unknown>> : [];
    if (linked.length) {
      out.linkedTodos = linked.map((t) => {
        const item: Record<string, unknown> = { id: t.id, title: t.title };
        if (t.done) item.done = true;
        if (t.dueDate) item.dueDate = t.dueDate;
        if (t.priority && t.priority !== 'normal') item.priority = t.priority;
        if (t.source === 'file') item.source = 'file';
        return item;
      });
    }
    const overrides = Array.isArray(raw.overrides) ? raw.overrides as TimetableOverride[] : [];
    if (overrides.length) out.overrides = overrides.map(compactOverride);
    return out;
  }

  // 2. Courses list
  if ('items' in raw && 'total' in raw && 'term' in raw) {
    const items = (raw.items as Array<{
      id: string;
      title: string;
      teacher: string;
      credits?: number;
      archived: boolean;
      openTodos: number;
      sessions: Array<{
        dayOfWeek: number;
        weeksLabel?: string;
        weeks?: number[];
        startSlot?: number;
        endSlot?: number;
        startTime?: string;
        endTime?: string;
        location?: string;
      }>;
    }>).map((c) => {
      const entry: Record<string, unknown> = { id: c.id, title: c.title };
      if (c.teacher) entry.teacher = c.teacher;
      if (c.credits !== undefined) entry.credits = c.credits;
      if (c.archived) entry.archived = true;
      if (c.openTodos > 0) entry.openTodos = c.openTodos;
      entry.sessions = c.sessions.map(formatCourseSessionLine);
      return entry;
    });
    const t = raw.term as { name: string; startDate: string; totalWeeks: number; activeProfileId: string } | null;
    const extra: Record<string, unknown> = {};
    if (t) extra.term = `${t.name} ${t.startDate} ${t.totalWeeks}周(${t.activeProfileId})`;
    return paginateEnvelope(items, Number(raw.total ?? items.length), Number(raw.offset ?? 0), extra);
  }

  // 3. Overrides list
  if ('items' in raw && 'total' in raw && !('date' in raw)) {
    const items = (raw.items as TimetableOverride[]).map(compactOverride);
    return paginateEnvelope(items, Number(raw.total ?? items.length), Number(raw.offset ?? 0));
  }

  // 4. Summary view
  if ('promptSummary' in raw) {
    const ts = raw.termStatus as TermDateStatus | undefined;
    const term = raw.term as TermConfig | null | undefined;
    const courseCount = Number(raw.courseCount ?? 0);
    const overrideCount = Number(raw.overrideCount ?? 0);
    if (!term && courseCount === 0) {
      return { status: 'empty', today: raw.today };
    }
    const out: Record<string, unknown> = {
      today: raw.today,
      ...formatTermStatusCompact(ts),
      courses: courseCount,
    };
    if (overrideCount > 0) out.overrides = overrideCount;
    if (term) {
      const activeProf = term.profiles[term.activeProfileId] ?? Object.values(term.profiles)[0];
      const others = Object.keys(term.profiles).filter((id) => id !== term.activeProfileId);
      const tObj: Record<string, unknown> = {
        name: term.name,
        startDate: term.startDate,
        totalWeeks: term.totalWeeks,
        profile: term.activeProfileId,
      };
      const slotsStr = formatSlotsCompact(activeProf);
      if (slotsStr) tObj.slots = slotsStr;
      if (others.length) tObj.otherProfiles = others;
      out.term = tObj;
    }
    if (typeof raw.promptSummary === 'string' && raw.promptSummary) out.brief = raw.promptSummary;
    return out;
  }

  // 5. Week view
  if ('days' in raw && Array.isArray(raw.days)) {
    const weekStr = `${raw.week}/${raw.totalWeeks}`;
    const days = (raw.days as Array<{
      date: string;
      dayOfWeek: number;
      daySwap?: { followDayOfWeek: number; followWeek?: number; note?: string };
      wholeDayCancelled?: boolean;
      items: ResolvedClassOccurrence[];
      cancelledItems?: ResolvedClassOccurrence[];
    }>).flatMap((d) => {
      const hasCancelled = Boolean(d.cancelledItems?.length);
      if (!d.items.length && !d.daySwap && !d.wholeDayCancelled && !hasCancelled) return [];
      const dayOut: Record<string, unknown> = { date: d.date, dow: d.dayOfWeek };
      if (d.daySwap) {
        dayOut.daySwap = `按周${d.daySwap.followDayOfWeek}` +
          (d.daySwap.followWeek ? `第${d.daySwap.followWeek}周` : '') +
          (d.daySwap.note ? `(${d.daySwap.note})` : '');
      }
      if (d.wholeDayCancelled) dayOut.wholeDayCancelled = true;
      if (d.items.length) dayOut.items = d.items.map((item) => compactClassItem(item, false));
      if (hasCancelled) dayOut.cancelled = d.cancelledItems!.map((item) => compactClassItem(item, false));
      return [dayOut];
    });
    if (!days.length) return { status: 'empty', week: weekStr };
    return { week: weekStr, days };
  }

  // 6. Empty unconfigured week response
  if (raw.status === 'empty' && typeof raw.reason === 'string') {
    return { status: 'empty', reason: raw.reason };
  }

  // 7. Single-day view ('today' or 'date')
  const isToday = typeof raw.currentTime === 'string';
  const items = Array.isArray(raw.items) ? (raw.items as ResolvedClassOccurrence[]).map((item) => compactClassItem(item, isToday)) : [];
  const cancelledItems = Array.isArray(raw.cancelledItems)
    ? (raw.cancelledItems as ResolvedClassOccurrence[]).map((item) => compactClassItem(item, isToday))
    : undefined;
  const cancelledCount = typeof raw.cancelledCount === 'number' ? raw.cancelledCount : 0;
  const conflicts = typeof raw.conflicts === 'number' ? raw.conflicts : 0;
  const daySwap = raw.daySwap as { id?: string; followDayOfWeek: number; followWeek?: number; note?: string } | undefined;
  const wholeDayCancelled = raw.wholeDayCancelled === true;
  const te = raw.tomorrowEarly as { hasEarlyClass?: boolean; earlyClasses?: Array<{ title: string; startTime?: string; location?: string }> } | undefined;
  const tomorrowEarly = te?.hasEarlyClass && te.earlyClasses?.length
    ? te.earlyClasses.map((c) => `${c.startTime ?? ''} ${c.title}${c.location ? '@' + c.location : ''}`.trim())
    : undefined;

  const isEmptyDay = items.length === 0 && !daySwap && !wholeDayCancelled && !(cancelledItems?.length);
  const out: Record<string, unknown> = {};
  if (isEmptyDay) out.status = 'empty';
  out.date = raw.date;
  out.dow = raw.dayOfWeek;
  Object.assign(out, formatTermStatusCompact(raw.termStatus as TermDateStatus | undefined));
  if (isToday) out.now = raw.currentTime;
  if (daySwap) {
    out.daySwap = `按周${daySwap.followDayOfWeek}` +
      (daySwap.followWeek ? `第${daySwap.followWeek}周` : '') +
      (daySwap.note ? `(${daySwap.note})` : '');
  }
  if (wholeDayCancelled) out.wholeDayCancelled = true;
  if (items.length) out.items = items;
  if (cancelledItems?.length) out.cancelled = cancelledItems;
  else if (cancelledCount > 0) out.cancelledCount = cancelledCount;
  if (conflicts > 0) out.conflicts = conflicts;
  if (tomorrowEarly) out.tomorrowEarly = tomorrowEarly;
  return out;
}

export function compactToolPayload(method: string, result: unknown): unknown {
  if (!result || typeof result !== 'object') return result;
  const raw = result as Record<string, unknown>;

  switch (method) {
    case 'moment_list': {
      const items = (raw.items as MomentView[]).map(compactMomentView);
      return paginateEnvelope(items, Number(raw.total ?? items.length), Number(raw.offset ?? 0));
    }
    case 'moment_add':
    case 'moment_update':
      return compactMomentRecord(raw.record as Moment, typeof raw.sync === 'string' ? raw.sync : undefined);
    case 'moment_delete': {
      const rec = raw.record as Moment;
      const out: Record<string, unknown> = { deleted: rec.id, title: rec.title };
      if (typeof raw.affected === 'number' && raw.affected > 0) out.affectedTodos = raw.affected;
      if (typeof raw.sync === 'string' && raw.sync !== 'local') out.sync = raw.sync;
      return out;
    }
    case 'todo_list': {
      const items = (raw.items as UnifiedTodoView[]).map(compactTodoView);
      return paginateEnvelope(items, Number(raw.total ?? items.length), Number(raw.offset ?? 0));
    }
    case 'todo_add':
    case 'todo_toggle':
    case 'todo_complete':
    case 'todo_reopen':
    case 'todo_update': {
      if (raw.batch === true && Array.isArray(raw.items)) {
        const items = (raw.items as Array<{
          record: Todo | FileTodoEntry;
          source?: string;
          repeated?: boolean;
          completedDate?: string;
          nextDueDate?: string;
          rolledBack?: boolean;
        }>).map((entry) =>
          compactTodoRecord(entry.record, {
            source: entry.source,
            repeated: entry.repeated,
            completedDate: entry.completedDate,
            nextDueDate: entry.nextDueDate,
            rolledBack: entry.rolledBack,
          }),
        );
        const out: Record<string, unknown> = { count: items.length, items };
        if (typeof raw.sync === 'string' && raw.sync !== 'local') out.sync = raw.sync;
        return out;
      }
      return compactTodoRecord(raw.record as Todo | FileTodoEntry, {
        source: typeof raw.source === 'string' ? raw.source : undefined,
        fileWritten: raw.fileWritten === true,
        fileNote: typeof raw.fileNote === 'string' && raw.fileNote ? raw.fileNote : undefined,
        sync: typeof raw.sync === 'string' ? raw.sync : undefined,
        repeated: raw.repeated === true,
        completedDate: typeof raw.completedDate === 'string' ? raw.completedDate : undefined,
        nextDueDate: typeof raw.nextDueDate === 'string' ? raw.nextDueDate : undefined,
        rolledBack: raw.rolledBack === true,
      });
    }
    case 'todo_delete': {
      const rec = raw.record as Todo;
      const out: Record<string, unknown> = { deleted: rec.id, title: rec.title };
      if (typeof raw.sync === 'string' && raw.sync !== 'local') out.sync = raw.sync;
      return out;
    }
    case 'sync_now': {
      const out: Record<string, unknown> = { mode: raw.mode };
      if (typeof raw.direction === 'string') out.direction = raw.direction;
      if (typeof raw.pulled === 'number') out.pulled = raw.pulled;
      if (typeof raw.pushed === 'number') out.pushed = raw.pushed;
      if (typeof raw.conflicts === 'number' && raw.conflicts > 0) {
        out.conflicts = raw.conflicts;
        const cItems = Array.isArray(raw.conflictItems) ? raw.conflictItems as Array<Record<string, unknown>> : [];
        if (cItems.length) {
          out.conflictItems = cItems.map((c) => {
            const ci: Record<string, unknown> = { id: c.id, kind: c.kind, local: c.localTitle };
            if (c.remoteTitle) ci.remote = c.remoteTitle;
            return ci;
          });
        }
      }
      if (typeof raw.error === 'string' && raw.error) out.error = raw.error;
      if (typeof raw.message === 'string' && raw.message) out.message = raw.message;
      return out;
    }
    case 'timetable_get':
      return compactTimetableGet(raw);
    case 'timetable_term_set': {
      const term = raw.term as TermConfig;
      const activeProf = term.profiles[term.activeProfileId] ?? Object.values(term.profiles)[0];
      const others = Object.keys(term.profiles).filter((id) => id !== term.activeProfileId);
      const out: Record<string, unknown> = {
        name: term.name,
        startDate: term.startDate,
        totalWeeks: term.totalWeeks,
        profile: term.activeProfileId,
      };
      const slotsStr = formatSlotsCompact(activeProf);
      if (slotsStr) out.slots = slotsStr;
      if (term.slotsConfirmed === false) out.slotsConfirmed = false;
      if (others.length) out.otherProfiles = others;
      return out;
    }
    case 'timetable_bulk_upsert': {
      const out: Record<string, unknown> = {
        created: raw.created,
        totalCourses: raw.totalCourses,
        totalSessions: raw.totalSessions,
      };
      if (typeof raw.updated === 'number' && raw.updated > 0) out.updated = raw.updated;
      if (typeof raw.removed === 'number' && raw.removed > 0) out.removed = raw.removed;
      if (raw.term && typeof raw.term === 'object') {
        const t = raw.term as { name: string; startDate: string; totalWeeks: number; activeProfileId: string; slotsConfirmed: boolean };
        out.term = {
          name: t.name,
          startDate: t.startDate,
          totalWeeks: t.totalWeeks,
          profile: t.activeProfileId,
          slotsConfirmed: t.slotsConfirmed,
        };
      }
      const overlaps = Array.isArray(raw.conflicts) ? raw.conflicts as SessionOverlap[] : [];
      if (overlaps.length) {
        out.conflicts = overlaps.map((c) => `周${c.dayOfWeek} ${c.courseA}/${c.courseB}(${c.timeRange})`);
      }
      out.warnings = Array.isArray(raw.warnings) ? raw.warnings : [];
      if (typeof raw.verifyHint === 'string' && raw.verifyHint) out.verifyHint = raw.verifyHint;
      return out;
    }
    case 'timetable_course_delete': {
      const out: Record<string, unknown> = { deleted: raw.deletedId, title: raw.title };
      if (typeof raw.affectedTodos === 'number' && raw.affectedTodos > 0) out.affectedTodos = raw.affectedTodos;
      return out;
    }
    case 'timetable_override_set': {
      const out: Record<string, unknown> = { action: raw.action };
      if (raw.override && typeof raw.override === 'object') {
        out.override = compactOverride(raw.override as TimetableOverride);
      }
      return out;
    }
    default:
      return result;
  }
}

/** Single-line compact JSON with hard char cap + pagination hints (per Unnori tools-and-receipts spec). */
export function packBotReceipt(method: string, result: unknown): string {
  const payload = compactToolPayload(method, result);
  const raw = JSON.stringify(payload);
  if (raw.length <= MAX_RECEIPT_CHARS) return raw;
  if (payload && typeof payload === 'object' && Array.isArray((payload as { items?: unknown }).items)) {
    const obj = payload as Record<string, unknown> & { items: unknown[]; offset?: number };
    const kept: unknown[] = [];
    for (const item of obj.items) {
      kept.push(item);
      const probe = JSON.stringify({
        ...obj,
        items: kept,
        shown: kept.length,
        truncated: true,
        nextOffset: (obj.offset ?? 0) + kept.length,
      });
      if (probe.length > MAX_RECEIPT_CHARS && kept.length > 1) {
        kept.pop();
        break;
      }
    }
    return JSON.stringify({
      ...obj,
      items: kept,
      shown: kept.length,
      truncated: true,
      nextOffset: (obj.offset ?? 0) + kept.length,
    });
  }
  return raw.slice(0, MAX_RECEIPT_CHARS - 24) + '...(已截断，请按分页或单条查询)';
}
