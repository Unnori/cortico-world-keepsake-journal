import type {
  CivilDate, Course, OverrideKind, ScheduleProfile, TimeSlot, TimetableOverride, TimetableTone,
} from '../model.ts';
import type { ResolvedClassOccurrence } from '../timetable.ts';
import { localizeProfileName } from './calendar-locale.ts';
import { fmtUi, formatTodoRepeatLabel, pickBrowserLocale } from './i18n.ts';
import { svgIcon } from './icons.ts';
import { openModalShell, openTodoModal } from './modals.ts';
import {
  activeProfileUi, defaultSlotsUi, formatWeeksUi, isoWeekdayZhUi, mondayOfWeekUi,
  resolveWeekDaysUi, weekOverridesUi,
} from './timetable-calc.ts';
import type { CalendarMonthPayload, JournalAdapter, JournalSnapshot } from './types.ts';

const TONE_IDS: readonly TimetableTone[] = [
  'lavender', 'coral', 'teal', 'amber', 'cobalt', 'sakura',
  'lime', 'orchid', 'sky', 'berry', 'mint', 'slate',
];

const OVERRIDE_KINDS: readonly OverrideKind[] = ['cancel', 'modify', 'extra', 'day_swap'];

function overrideLabel(kind: OverrideKind, dict: Record<string, string>): string {
  return dict[`ui.tt.override.${kind}`] ?? kind;
}

function formatSlotSpan(start: number, end: number | undefined, dict: Record<string, string>): string {
  if (end !== undefined && end !== start) {
    return fmtUi(dict['ui.tt.slotRangeBadge'], { start, end });
  }
  return fmtUi(dict['ui.tt.slotBadge'], { slot: start });
}

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export interface TimetableViewState {
  selectedWeek: number | null;
  flipDir?: 'prev' | 'next' | '';
}

export function renderTimetableView(
  doc: Document,
  root: HTMLElement,
  snap: JournalSnapshot,
  calendar: CalendarMonthPayload | null,
  adapter: JournalAdapter,
  dict: Record<string, string>,
  viewState: TimetableViewState,
  signal: AbortSignal,
  onChanged: () => Promise<void>,
  onRerender: () => void,
): HTMLElement {
  const wrap = el(doc, 'div', 'mtj-tt-wrap');
  const tt = snap.timetable;
  const term = tt.term;
  const totalWeeks = term?.totalWeeks ?? 20;
  const currentWeek = tt.termStatus.week;

  if (viewState.selectedWeek === null) {
    viewState.selectedWeek = currentWeek ?? 1;
  }
  const activeWeek = Math.min(Math.max(1, viewState.selectedWeek), totalWeeks);
  viewState.selectedWeek = activeWeek;

  const profile = activeProfileUi(term, dict);
  const weekDays = resolveWeekDaysUi(tt, activeWeek, snap.today, dict);
  const activeWeekOverrides = weekOverridesUi(tt, weekDays);
  const calDayMap = new Map((calendar?.days ?? []).map((d) => [d.date, d]));
  const openCourseTodoCount = new Map<string, number>();
  for (const t of snap.todos) {
    if (!t.done && t.linkedCourseId) {
      openCourseTodoCount.set(t.linkedCourseId, (openCourseTodoCount.get(t.linkedCourseId) ?? 0) + 1);
    }
  }
  for (const ft of snap.fileTodos) {
    if (ft.status === 'active' && !ft.done && ft.linkedCourseId) {
      openCourseTodoCount.set(ft.linkedCourseId, (openCourseTodoCount.get(ft.linkedCourseId) ?? 0) + 1);
    }
  }

  // 1. Compact Single-Header Term & Week Control Bar
  const toolbar = el(doc, 'section', 'mtj-paper-sheet mtj-tt-toolbar');
  const topRow = el(doc, 'div', 'mtj-tt-top-row');

  const leftGroup = el(doc, 'div', 'mtj-tt-left-group');
  const titleLine = el(doc, 'div', 'mtj-tt-title-line');
  titleLine.append(
    el(doc, 'h3', 'mtj-section-title', term ? term.name : dict['ui.tt.unconfigured']),
  );
  if (term && tt.termStatus.status !== 'in_term') {
    const statusText = tt.termStatus.status === 'before_term'
      ? fmtUi(dict['ui.tt.beforeTerm'], { days: tt.termStatus.daysUntilStart ?? 0 })
      : dict['ui.tt.afterTerm'];
    const st = el(doc, 'span', 'mtj-un-pill', statusText);
    st.dataset.tone = 'slate';
    titleLine.append(st);
  }
  leftGroup.append(titleLine);

  const setWeek = (next: number, dir: 'prev' | 'next' | '' = '') => {
    viewState.selectedWeek = Math.min(Math.max(1, next), totalWeeks);
    viewState.flipDir = dir;
    adapter.setMemo('ttWeek', viewState.selectedWeek);
    onRerender();
  };

  // Week navigation inline with term title
  const weekNav = el(doc, 'div', 'mtj-tt-week-nav');
  const prevW = el(doc, 'button', 'mtj-btn icon soft');
  prevW.type = 'button';
  prevW.disabled = activeWeek <= 1;
  prevW.setAttribute('aria-label', dict['ui.tt.prevWeekAria']);
  prevW.append(svgIcon(doc, 'chevronLeft', 15));
  prevW.addEventListener('click', () => setWeek(activeWeek - 1, 'prev'), { signal });

  const weekSel = el(doc, 'select', 'mtj-select mtj-tt-week-sel');
  for (let w = 1; w <= totalWeeks; w++) {
    const opt = el(
      doc,
      'option',
      '',
      currentWeek === w ? fmtUi(dict['ui.tt.weekOptCurrent'], { week: w }) : fmtUi(dict['ui.tt.weekOpt'], { week: w }),
    );
    opt.value = String(w);
    weekSel.append(opt);
  }
  weekSel.value = String(activeWeek);
  weekSel.addEventListener('change', () => {
    const next = Number(weekSel.value);
    setWeek(next, next > activeWeek ? 'next' : 'prev');
  }, { signal });

  const nextW = el(doc, 'button', 'mtj-btn icon soft');
  nextW.type = 'button';
  nextW.disabled = activeWeek >= totalWeeks;
  nextW.setAttribute('aria-label', dict['ui.tt.nextWeekAria']);
  nextW.append(svgIcon(doc, 'chevronRight', 15));
  nextW.addEventListener('click', () => setWeek(activeWeek + 1, 'next'), { signal });

  weekNav.append(prevW, weekSel, nextW);
  if (currentWeek && activeWeek !== currentWeek) {
    const backBtn = el(doc, 'button', 'mtj-btn sm soft mtj-tt-this-week-btn is-away', dict['ui.btn.thisWeek']);
    backBtn.type = 'button';
    backBtn.setAttribute('aria-label', dict['ui.btn.thisWeek']);
    backBtn.addEventListener('click', () => setWeek(currentWeek, currentWeek > activeWeek ? 'next' : 'prev'), { signal });
    weekNav.append(backBtn);
  }
  leftGroup.append(weekNav);

  const controls = el(doc, 'div', 'mtj-tt-controls');

  // Summer / Winter profile quick switcher
  const profileIds = term ? Object.values(term.profiles) : [];
  if (profileIds.length > 1) {
    const profGroup = el(doc, 'div', 'mtj-tt-prof-group');
    for (const p of profileIds) {
      const displayName = localizeProfileName(p, dict);
      const btn = el(doc, 'button', p.id === profile.id ? 'mtj-chip active' : 'mtj-chip', displayName);
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        if (p.id === profile.id) return;
        btn.disabled = true;
        try {
          await adapter.mutate('timetable_term_set', { activeProfileId: p.id });
          if (adapter.signal.aborted) return;
          await onChanged();
          adapter.toast(fmtUi(dict['ui.tt.switchedProfileToast'], { name: displayName }));
        } catch (err) {
          adapter.toast(err instanceof Error ? err.message : String(err), 'bad');
          btn.disabled = false;
        }
      }, { signal });
      profGroup.append(btn);
    }
    controls.append(profGroup);
  }

  const activeCourseCount = tt.courses.filter((c) => !c.archived).length;
  const overrideBtn = el(doc, 'button', 'mtj-btn sm soft');
  overrideBtn.type = 'button';
  overrideBtn.title = dict['ui.btn.addOverride'];
  overrideBtn.append(svgIcon(doc, 'swap', 14), el(doc, 'span', '', dict['ui.tt.btnOverrideShort']));
  overrideBtn.addEventListener('click', () => openOverrideModal(root, adapter, snap, onChanged, { defaultDate: snap.today }), { signal });

  const listBtn = el(doc, 'button', 'mtj-btn sm soft');
  listBtn.type = 'button';
  listBtn.title = dict['ui.btn.courseList'];
  listBtn.append(svgIcon(doc, 'list', 14), el(doc, 'span', '', fmtUi(dict['ui.tt.btnCoursesShort'], { count: activeCourseCount })));
  listBtn.addEventListener('click', () => openCourseListModal(root, adapter, snap, onChanged), { signal });

  const termBtn = el(doc, 'button', 'mtj-btn icon soft');
  termBtn.type = 'button';
  termBtn.title = dict['ui.btn.termSettings'];
  termBtn.setAttribute('aria-label', dict['ui.btn.termSettings']);
  termBtn.append(svgIcon(doc, 'sliders', 15));
  termBtn.addEventListener('click', () => openTermModal(root, adapter, snap, onChanged), { signal });

  controls.append(overrideBtn, listBtn, termBtn);
  topRow.append(leftGroup, controls);
  toolbar.append(topRow);

  // Quiet single-line status bar (replaces verbose desc + multi-pill ticket strip)
  const statusLine = el(doc, 'div', 'mtj-tt-status-line');
  if (term) {
    statusLine.append(el(doc, 'span', 'mtj-tt-status-seg', fmtUi(dict['ui.tt.subActive'], {
      start: weekDays[0].date.slice(5),
      end: weekDays[6].date.slice(5),
      profile: localizeProfileName(profile, dict),
    })));
  } else {
    statusLine.append(el(doc, 'span', 'mtj-tt-status-seg', dict['ui.tt.subUnconfigured']));
  }

  const todayItems = tt.todaySchedule.items;
  const ongoing = todayItems.find((i) => i.liveStatus === 'in_progress');
  const upcoming = todayItems.find((i) => i.liveStatus === 'upcoming');
  const todayText = todayItems.length
    ? fmtUi(dict['ui.tt.todayCount'], { label: dict['ui.tt.todayClasses'], count: todayItems.length }) +
      (ongoing
        ? fmtUi(dict['ui.tt.todayOngoing'], { title: ongoing.title })
        : upcoming
          ? fmtUi(dict['ui.tt.todayNext'], { time: upcoming.startTime ?? '', title: upcoming.title })
          : dict['ui.tt.todayDone'])
    : dict['ui.tt.noClassToday'];
  statusLine.append(
    el(doc, 'span', 'mtj-tt-status-sep', '·'),
    el(doc, 'span', ongoing ? 'mtj-tt-status-seg is-live' : 'mtj-tt-status-seg', todayText),
  );

  const early = tt.tomorrowEarly;
  const earlyText = early.earlyClasses.length
    ? fmtUi(dict['ui.tt.tomorrowEarlyDetail'], {
      label: dict['ui.tt.tomorrowEarly'],
      time: early.earlyClasses[0].startTime ?? '',
      title: early.earlyClasses[0].title,
      loc: early.earlyClasses[0].location ? '@' + early.earlyClasses[0].location : '',
    })
    : early.totalClasses > 0
      ? fmtUi(dict['ui.tt.tomorrowNoEarlyDetail'], {
        label: dict['ui.tt.tomorrowNoEarly'],
        time: early.firstClass?.startTime ?? '',
      })
      : dict['ui.tt.tomorrowNoClass'];
  statusLine.append(
    el(doc, 'span', 'mtj-tt-status-sep', '·'),
    el(doc, 'span', early.earlyClasses.length ? 'mtj-tt-status-seg is-warn' : 'mtj-tt-status-seg', earlyText),
  );
  toolbar.append(statusLine);

  // Active Overrides strip for this week
  if (activeWeekOverrides.length) {
    const ovStrip = el(doc, 'div', 'mtj-tt-override-strip');
    ovStrip.append(el(doc, 'span', 'mtj-tt-strip-label', dict['ui.tt.overrideStrip']));
    const courseMap = new Map(tt.courses.map((c) => [c.id, c.title]));
    for (const ov of activeWeekOverrides) {
      const chip = el(doc, 'button', 'mtj-un-pill mtj-tt-ov-chip');
      chip.type = 'button';
      chip.dataset.tone = ov.kind === 'cancel' ? 'sakura' : ov.kind === 'day_swap' ? 'amber' : 'lavender';
      const targetName = ov.courseId ? (courseMap.get(ov.courseId) ?? '') : '';
      const label = ov.kind === 'day_swap'
        ? `${ov.date.slice(5)} ${fmtUi(dict['ui.tt.daySwap'], { day: isoWeekdayZhUi(ov.followDayOfWeek ?? 1, dict) })}`
        : ov.kind === 'cancel'
          ? `${ov.date.slice(5)} ${targetName || dict['ui.tt.wholeCancel']} · ${dict['ui.tt.cancelled']}`
          : `${ov.date.slice(5)} ${ov.title || targetName} · ${overrideLabel(ov.kind, dict)}`;
      chip.textContent = label + (ov.note ? ` (${ov.note.slice(0, 14)})` : '');
      chip.title = dict['ui.tt.overrideChipTip'];
      chip.addEventListener('click', () => openOverrideModal(root, adapter, snap, onChanged, { override: ov }), { signal });
      ovStrip.append(chip);
    }
    toolbar.append(ovStrip);
  }
  wrap.append(toolbar);

  // 2. Empty state when no courses and no overrides
  const activeCourses = tt.courses.filter((c) => !c.archived);
  if (activeCourses.length === 0 && tt.overrides.length === 0) {
    const emptySheet = el(doc, 'section', 'mtj-paper-sheet mtj-empty mtj-tt-empty');
    emptySheet.append(
      svgIcon(doc, 'timetable', 34),
      el(doc, 'h4', 'mtj-tt-empty-title', dict['ui.tt.emptyTitle']),
      el(doc, 'p', '', dict['ui.tt.emptyDesc']),
    );
    const ctaRow = el(doc, 'div', 'mtj-row-wrap');
    const setupTermBtn = el(doc, 'button', 'mtj-btn sm primary', term ? dict['ui.btn.addCourse'] : dict['ui.tt.setupCta']);
    setupTermBtn.type = 'button';
    setupTermBtn.addEventListener('click', () => {
      if (!term) openTermModal(root, adapter, snap, onChanged);
      else openCourseModal(root, adapter, snap, onChanged);
    }, { signal });
    ctaRow.append(setupTermBtn);
    emptySheet.append(ctaRow);
    wrap.append(emptySheet);
    return wrap;
  }

  // 3. Weekly Timetable Grid
  const slots = profile.slots.length ? profile.slots : defaultSlotsUi(dict).slots;
  const maxSlotIndex = Math.max(slots[slots.length - 1]?.index ?? 12, ...weekDays.flatMap((d) =>
    [...d.items, ...d.cancelledItems].map((i) => i.endSlot ?? i.startSlot ?? 0)));
  const slotMap = new Map(slots.map((s) => [s.index, s]));
  const rowCount = Math.min(Math.max(maxSlotIndex, 8), 20);

  const flipCls = viewState.flipDir === 'next' ? ' mtj-flip-next' : viewState.flipDir === 'prev' ? ' mtj-flip-prev' : '';
  viewState.flipDir = '';
  const gridSheet = el(doc, 'section', 'mtj-paper-sheet mtj-tt-grid-sheet' + flipCls);
  const scrollWrap = el(doc, 'div', 'mtj-tt-scroll');
  const grid = el(doc, 'div', 'mtj-tt-grid');
  grid.style.setProperty('--mtj-tt-rows', String(rowCount));
  const liveUids = new Set(tt.todaySchedule.items.filter((i) => i.liveStatus === 'in_progress').map((i) => i.uid));

  // Corner header
  const corner = el(doc, 'div', 'mtj-tt-corner');
  corner.append(el(doc, 'span', '', `W${activeWeek}`));
  grid.append(corner);

  // Day column headers (Mon..Sun)
  for (let dIdx = 0; dIdx < 7; dIdx++) {
    const day = weekDays[dIdx];
    const isToday = day.date === snap.today;
    const calMeta = calDayMap.get(day.date);
    const head = el(doc, 'div', `mtj-tt-day-head${isToday ? ' today' : ''}`);
    head.style.gridColumn = String(dIdx + 2);
    head.style.gridRow = '1';

    const line1 = el(doc, 'div', 'mtj-tt-day-name-row');
    line1.append(el(doc, 'span', 'mtj-tt-day-name', isoWeekdayZhUi(dIdx + 1, dict)));
    if (calMeta?.holiday) {
      line1.append(el(
        doc,
        'span',
        'mtj-tt-hol-flag ' + calMeta.holiday.kind,
        calMeta.holiday.kind === 'off' ? dict['ui.cal.flagOff'] : dict['ui.cal.flagWork'],
      ));
    }
    head.append(line1, el(doc, 'div', 'mtj-tt-day-date', day.date.slice(5)));
    if (day.daySwap) {
      const swapTag = el(doc, 'span', 'mtj-tt-head-badge swap', fmtUi(dict['ui.tt.daySwap'], { day: isoWeekdayZhUi(day.daySwap.followDayOfWeek ?? 1, dict) }));
      head.append(swapTag);
    } else if (day.wholeDayCancel) {
      head.append(el(doc, 'span', 'mtj-tt-head-badge cancel', dict['ui.tt.wholeCancel']));
    }
    grid.append(head);
  }

  // Time rail + background slot cells
  for (let r = 1; r <= rowCount; r++) {
    const slot = slotMap.get(r);
    const rail = el(doc, 'div', 'mtj-tt-rail-cell');
    rail.style.gridColumn = '1';
    rail.style.gridRow = String(r + 1);
    rail.append(el(doc, 'span', 'mtj-tt-slot-num', String(r)));
    if (slot) {
      rail.append(
        el(doc, 'span', 'mtj-tt-slot-time', slot.startTime),
        el(doc, 'span', 'mtj-tt-slot-time dim', slot.endTime),
      );
    }
    grid.append(rail);

    for (let dIdx = 0; dIdx < 7; dIdx++) {
      const bg = el(doc, 'div', `mtj-tt-bg-cell${weekDays[dIdx].date === snap.today ? ' today' : ''}`);
      bg.style.gridColumn = String(dIdx + 2);
      bg.style.gridRow = String(r + 1);
      grid.append(bg);
    }
  }

  // Course blocks + collect custom-time non-slot sessions
  const customSessions: Array<{ date: CivilDate; dayOfWeek: number; occ: ResolvedClassOccurrence }> = [];

  for (let dIdx = 0; dIdx < 7; dIdx++) {
    const day = weekDays[dIdx];
    const allOccs = [...day.items, ...day.cancelledItems];
    const slotGroups = new Map<string, ResolvedClassOccurrence[]>();
    for (const occ of allOccs) {
      if (occ.startSlot === undefined) {
        customSessions.push({ date: day.date, dayOfWeek: dIdx + 1, occ });
        continue;
      }
      const start = Math.max(1, Math.min(rowCount, occ.startSlot));
      const end = Math.max(start, Math.min(rowCount, occ.endSlot ?? start));
      const key = `${start}-${end}`;
      const list = slotGroups.get(key) ?? [];
      list.push(occ);
      slotGroups.set(key, list);
    }

    for (const [key, group] of slotGroups) {
      const [start, end] = key.split('-').map(Number);
      const stack = el(doc, 'div', 'mtj-tt-slot-stack');
      stack.style.gridColumn = String(dIdx + 2);
      stack.style.gridRow = `${start + 1} / ${end + 2}`;

      for (const occ of group) {
        const isLive = liveUids.has(occ.uid);
        const card = el(doc, 'button', `mtj-tt-card${occ.isCancelled ? ' cancelled' : ''}${occ.hasConflict ? ' conflict' : ''}${isLive ? ' live' : ''}`);
        card.type = 'button';
        card.dataset.tone = occ.color;

        const top = el(doc, 'div', 'mtj-tt-card-title');
        if (isLive) top.append(el(doc, 'span', 'mtj-live-beacon'));
        top.append(el(doc, 'span', '', occ.title));
        card.append(top);
        if (occ.location) card.append(el(doc, 'div', 'mtj-tt-card-loc', '@' + occ.location));
        if (occ.teacher) card.append(el(doc, 'div', 'mtj-tt-card-meta', occ.teacher));

        const badges = el(doc, 'div', 'mtj-tt-card-badges');
        if (occ.isCancelled) badges.append(el(doc, 'span', 'mtj-tt-micro cancel', dict['ui.tt.cancelled']));
        if (occ.isModified) badges.append(el(doc, 'span', 'mtj-tt-micro mod', dict['ui.tt.modified']));
        if (occ.isExtra) badges.append(el(doc, 'span', 'mtj-tt-micro extra', dict['ui.tt.extra']));
        if (occ.hasConflict && !occ.isCancelled) badges.append(el(doc, 'span', 'mtj-tt-micro warn', dict['ui.tt.conflict']));
        const todoCount = occ.courseId ? (openCourseTodoCount.get(occ.courseId) ?? 0) : 0;
        if (todoCount > 0) badges.append(el(doc, 'span', 'mtj-tt-micro todo', fmtUi(dict['ui.tt.todoMicro'], { count: todoCount })));
        if (badges.childElementCount) card.append(badges);

        card.addEventListener('click', () => {
          openOccurrenceDetailModal(root, adapter, snap, dict, occ, onChanged);
        }, { signal });
        stack.append(card);
      }
      grid.append(stack);
    }
  }

  scrollWrap.append(grid);
  gridSheet.append(scrollWrap);

  // 4. Custom-time (non-slot) sessions strip
  if (customSessions.length) {
    const customBox = el(doc, 'div', 'mtj-tt-custom-box');
    const cHead = el(doc, 'div', 'mtj-head-stack');
    cHead.append(
      el(doc, 'h4', 'mtj-tt-subhead', dict['ui.tt.customStrip']),
      el(doc, 'p', 'mtj-desc', dict['ui.tt.customDesc']),
    );
    const cList = el(doc, 'div', 'mtj-tt-custom-list');
    for (const { date, dayOfWeek, occ } of customSessions) {
      const row = el(doc, 'button', `mtj-tt-custom-item${occ.isCancelled ? ' cancelled' : ''}`);
      row.type = 'button';
      row.dataset.tone = occ.color;
      row.append(
        el(doc, 'span', 'mtj-tt-custom-time', `${isoWeekdayZhUi(dayOfWeek, dict)} ${date.slice(5)} · ${occ.startTime ?? ''}${occ.endTime ? '–' + occ.endTime : ''}`),
        el(doc, 'strong', '', occ.title),
        el(doc, 'span', 'mtj-mini-item-meta', [occ.location ? '@' + occ.location : '', occ.teacher, occ.overrideNote].filter(Boolean).join(' · ')),
      );
      row.addEventListener('click', () => openOccurrenceDetailModal(root, adapter, snap, dict, occ, onChanged), { signal });
      cList.append(row);
    }
    customBox.append(cHead, cList);
    gridSheet.append(customBox);
  }

  wrap.append(gridSheet);
  return wrap;
}

function openOccurrenceDetailModal(
  container: HTMLElement,
  adapter: JournalAdapter,
  snap: JournalSnapshot,
  dict: Record<string, string>,
  occ: ResolvedClassOccurrence,
  onChanged: () => Promise<void>,
) {
  const doc = container.ownerDocument;
  const course = occ.courseId ? snap.timetable.courses.find((c) => c.id === occ.courseId) : undefined;
  const timePart = occ.startTime && occ.endTime ? `${occ.startTime}–${occ.endTime}` : '';
  const slotPart = occ.startSlot !== undefined ? ` (${formatSlotSpan(occ.startSlot, occ.endSlot, dict)})` : '';
  const sub = `${occ.date}${timePart ? ' · ' + timePart : ''}${slotPart}`;
  const { body, close, signal } = openModalShell(container, adapter, occ.title, false, sub, dict);

  const info = el(doc, 'div', 'mtj-tt-detail-stack');
  const metaRow = el(doc, 'div', 'mtj-row-wrap');
  if (occ.location) {
    const p = el(doc, 'span', 'mtj-un-pill', '@' + occ.location);
    p.dataset.tone = occ.color;
    metaRow.append(p);
  }
  if (occ.teacher) {
    const p = el(doc, 'span', 'mtj-un-pill', occ.teacher);
    p.dataset.tone = 'slate';
    metaRow.append(p);
  }
  if (course?.credits !== undefined) {
    const p = el(doc, 'span', 'mtj-un-pill', fmtUi(dict['ui.tt.credits'], { credits: course.credits }));
    p.dataset.tone = 'mint';
    metaRow.append(p);
  }
  if (occ.isCancelled) {
    const p = el(doc, 'span', 'mtj-un-pill', dict['ui.tt.cancelled']);
    p.dataset.tone = 'sakura';
    metaRow.append(p);
  }
  if (occ.isModified) {
    const p = el(doc, 'span', 'mtj-un-pill', dict['ui.tt.modified']);
    p.dataset.tone = 'amber';
    metaRow.append(p);
  }
  if (occ.isExtra) {
    const p = el(doc, 'span', 'mtj-un-pill', dict['ui.tt.extra']);
    p.dataset.tone = 'lavender';
    metaRow.append(p);
  }
  info.append(metaRow);

  if (occ.overrideNote) info.append(el(doc, 'p', 'mtj-desc', fmtUi(dict['ui.tt.overrideNotePrefix'], { note: occ.overrideNote })));
  if (occ.note && occ.note !== occ.overrideNote) info.append(el(doc, 'p', 'mtj-desc', occ.note));

  if (course) {
    const sec = el(doc, 'div', 'mtj-tt-detail-block');
    sec.append(el(doc, 'div', 'mtj-tt-detail-label', dict['ui.tt.allSessions']));
    for (const s of course.sessions) {
      const timeLabel = s.startTime && s.endTime
        ? `${s.startTime}–${s.endTime}`
        : formatSlotSpan(s.startSlot ?? 1, s.endSlot, dict);
      sec.append(el(doc, 'div', 'mtj-mini-item-meta',
        `${isoWeekdayZhUi(s.dayOfWeek, dict)} · ${timeLabel} · ${formatWeeksUi(s.weeks, dict)}${s.location ? ' · @' + s.location : ''}`));
    }
    info.append(sec);

    const linkedTodos: Array<{
      id: string;
      title: string;
      done: boolean;
      dueDate?: string;
      repeatLabel?: string;
      isFile: boolean;
    }> = [
      ...snap.todos
        .filter((t) => t.linkedCourseId === course.id)
        .map((t) => ({
          id: t.id,
          title: t.title,
          done: t.done,
          dueDate: t.dueDate,
          repeatLabel: t.repeat ? formatTodoRepeatLabel(t.repeat, dict) : undefined,
          isFile: false,
        })),
      ...snap.fileTodos
        .filter((f) => f.status === 'active' && f.linkedCourseId === course.id)
        .map((f) => ({ id: f.id, title: f.title, done: f.done, dueDate: f.dueDate, isFile: true })),
    ];
    const todoBlock = el(doc, 'div', 'mtj-tt-detail-block');
    const tHead = el(doc, 'div', 'mtj-row-wrap');
    tHead.style.justifyContent = 'space-between';
    tHead.append(el(doc, 'div', 'mtj-tt-detail-label', fmtUi(dict['ui.tt.linkedTodos'], { count: linkedTodos.length })));
    const addTodoBtn = el(doc, 'button', 'mtj-btn sm soft', dict['ui.tt.addLinkedTodo']);
    addTodoBtn.type = 'button';
    addTodoBtn.addEventListener('click', () => {
      close();
      openTodoModal(container, adapter, snap, onChanged, { linkedCourseId: course.id });
    }, { signal });
    tHead.append(addTodoBtn);
    todoBlock.append(tHead);

    if (linkedTodos.length) {
      for (const todo of linkedTodos) {
        const row = el(doc, 'label', 'mtj-check-line');
        const cb = el(doc, 'input');
        cb.type = 'checkbox';
        cb.checked = todo.done;
        const formatLinkedLabel = (due?: string) =>
          todo.title +
          (due ? ` (${due})` : '') +
          (todo.repeatLabel ? ` · ${todo.repeatLabel}` : '') +
          (todo.isFile ? ' · todo.md' : '');
        const labelSpan = el(doc, 'span', todo.done ? 'mtj-strike' : '', formatLinkedLabel(todo.dueDate));
        cb.addEventListener('change', async () => {
          const nextDone = cb.checked;
          cb.disabled = true;
          try {
            const res = await adapter.mutate('todo_toggle', { id: todo.id, done: nextDone }) as {
              fileWritten?: boolean;
              fileNote?: string;
              fileNoteCode?: 'unconfigured' | 'not_found';
              repeated?: boolean;
              nextDueDate?: string;
            };
            if (res?.repeated && res.nextDueDate) {
              cb.checked = false;
              labelSpan.className = '';
              labelSpan.textContent = formatLinkedLabel(res.nextDueDate);
              adapter.toast(fmtUi(dict['ui.todo.repeat.advancedToast'], { date: res.nextDueDate }));
            } else {
              labelSpan.className = nextDone ? 'mtj-strike' : '';
            }
            await onChanged();
            if (todo.isFile) {
              if (res?.fileWritten) adapter.toast(dict['ui.todo.fileWrittenToast']);
              else if (res?.fileNoteCode === 'unconfigured') adapter.toast(dict['ui.todo.fileNoteUnconfigured']);
              else if (res?.fileNoteCode === 'not_found') adapter.toast(dict['ui.todo.fileNoteNotFound']);
              else if (res?.fileNote) adapter.toast(res.fileNote);
              else adapter.toast(nextDone ? dict['ui.todo.fileCheckedToast'] : dict['ui.todo.fileReopenedToast']);
            }
          } catch (e) {
            adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
            cb.checked = !nextDone;
          } finally {
            cb.disabled = false;
          }
        }, { signal });
        row.append(cb, labelSpan);
        todoBlock.append(row);
      }
    } else {
      todoBlock.append(el(doc, 'p', 'mtj-desc', dict['ui.tt.noLinkedTodos']));
    }
    info.append(todoBlock);
  }

  const foot = el(doc, 'div', 'mtj-modal-foot mtj-tt-detail-foot');
  if (course && !occ.isCancelled) {
    const cancelDayBtn = el(doc, 'button', 'mtj-btn sm soft', dict['ui.tt.quickCancel']);
    cancelDayBtn.type = 'button';
    cancelDayBtn.addEventListener('click', async () => {
      await adapter.mutate('timetable_override_set', {
        action: 'upsert',
        date: occ.date,
        kind: 'cancel',
        courseId: course.id,
        sessionId: occ.sessionId,
        note: dict['ui.tt.singleDayCancelNote'],
      });
      if (adapter.signal.aborted) return;
      close();
      await onChanged();
      adapter.toast(dict['ui.tt.singleDayCancelToast']);
    }, { signal });

    const modDayBtn = el(doc, 'button', 'mtj-btn sm soft', dict['ui.tt.quickModify']);
    modDayBtn.type = 'button';
    modDayBtn.addEventListener('click', () => {
      close();
      openOverrideModal(container, adapter, snap, onChanged, {
        defaultDate: occ.date,
        defaultKind: 'modify',
        defaultCourseId: course.id,
        defaultSessionId: occ.sessionId,
        defaultLocation: occ.location,
      });
    }, { signal });
    foot.append(cancelDayBtn, modDayBtn);
  }

  if (occ.overrideId) {
    const rmOvBtn = el(doc, 'button', 'mtj-btn sm danger', dict['ui.tt.removeOverrideBtn']);
    rmOvBtn.type = 'button';
    rmOvBtn.addEventListener('click', async () => {
      await adapter.mutate('timetable_override_set', { action: 'delete', id: occ.overrideId });
      if (adapter.signal.aborted) return;
      close();
      await onChanged();
      adapter.toast(dict['ui.tt.removeOverrideToast']);
    }, { signal });
    foot.append(rmOvBtn);
  }

  if (course) {
    const editBtn = el(doc, 'button', 'mtj-btn sm primary', dict['ui.tt.editCourseBtn']);
    editBtn.type = 'button';
    editBtn.addEventListener('click', () => {
      close();
      openCourseModal(container, adapter, snap, onChanged, course);
    }, { signal });

    const delBtn = el(doc, 'button', 'mtj-btn sm danger', dict['ui.tt.deleteCourseBtn']);
    delBtn.type = 'button';
    delBtn.addEventListener('click', async () => {
      if (!await adapter.confirm(
        fmtUi(dict['ui.tt.deleteCourseTitle'], { title: course.title }),
        dict['ui.tt.deleteCourseBody'],
        true,
      )) return;
      await adapter.mutate('timetable_course_delete', { id: course.id, cascadeTodos: false });
      if (adapter.signal.aborted) return;
      close();
      await onChanged();
      adapter.toast(dict['ui.tt.deletedCourseToast']);
    }, { signal });
    foot.append(editBtn, delBtn);
  }

  info.append(foot);
  body.append(info);
}

export function openCourseModal(
  container: HTMLElement,
  adapter: JournalAdapter,
  snap: JournalSnapshot,
  onSaved: () => Promise<void>,
  course?: Course,
) {
  const doc = container.ownerDocument;
  const dict = pickBrowserLocale(adapter.language, snap.localeOverlay);
  const totalWeeks = snap.timetable.term?.totalWeeks ?? 20;
  const { body, close, signal } = openModalShell(
    container,
    adapter,
    course ? fmtUi(dict['ui.tt.courseModalEditTitle'], { title: course.title }) : dict['ui.btn.addCourse'],
    true,
    dict['ui.tt.courseModalSub'],
    dict,
  );

  const form = el(doc, 'form');
  const grid = el(doc, 'div', 'mtj-form-grid');
  const makeField = (label: string, control: HTMLElement, full = false) => {
    const wrap = el(doc, 'label', full ? 'mtj-field full' : 'mtj-field');
    wrap.append(el(doc, 'span', '', label), control);
    return wrap;
  };

  const titleInput = el(doc, 'input', 'mtj-input');
  titleInput.required = true;
  titleInput.maxLength = 120;
  titleInput.placeholder = dict['ui.tt.courseTitlePlaceholder'];
  titleInput.value = course?.title ?? '';

  const teacherInput = el(doc, 'input', 'mtj-input');
  teacherInput.maxLength = 80;
  teacherInput.placeholder = dict['ui.tt.teacherPlaceholder'];
  teacherInput.value = course?.teacher ?? '';

  const creditsInput = el(doc, 'input', 'mtj-input');
  creditsInput.type = 'number';
  creditsInput.step = '0.5';
  creditsInput.min = '0';
  creditsInput.max = '30';
  creditsInput.placeholder = dict['ui.tt.creditsPlaceholder'];
  creditsInput.value = course?.credits !== undefined ? String(course.credits) : '';

  let selectedColor: TimetableTone = course?.color ?? 'lavender';
  const colorWrap = el(doc, 'div', 'mtj-field full');
  colorWrap.append(el(doc, 'span', '', dict['ui.tt.colorPalette']));
  const swatchRow = el(doc, 'div', 'mtj-row-wrap');
  const swatchBtns = new Map<TimetableTone, HTMLButtonElement>();
  for (const id of TONE_IDS) {
    const b = el(doc, 'button', 'mtj-un-pill mtj-tone-pick', dict[`ui.tt.tone.${id}`]);
    b.type = 'button';
    b.dataset.tone = id;
    b.classList.toggle('selected', id === selectedColor);
    b.addEventListener('click', () => {
      selectedColor = id;
      for (const [tid, btn] of swatchBtns) btn.classList.toggle('selected', tid === selectedColor);
    }, { signal });
    swatchBtns.set(id, b);
    swatchRow.append(b);
  }
  colorWrap.append(swatchRow);

  const noteInput = el(doc, 'input', 'mtj-input');
  noteInput.maxLength = 1000;
  noteInput.placeholder = dict['ui.tt.courseNotePlaceholder'];
  noteInput.value = course?.note ?? '';

  grid.append(
    makeField(dict['ui.tt.fieldCourseName'], titleInput, true),
    makeField(dict['ui.tt.fieldTeacher'], teacherInput),
    makeField(dict['ui.tt.fieldCredits'], creditsInput),
    colorWrap,
    makeField(dict['ui.tt.fieldNote'], noteInput, true),
  );
  form.append(grid);

  interface DraftSession {
    id?: string;
    dayOfWeek: number;
    weeks: Set<number>;
    mode: 'slot' | 'time';
    startSlot: number;
    endSlot: number;
    startTime: string;
    endTime: string;
    location: string;
  }

  const drafts: DraftSession[] = course?.sessions.length
    ? course.sessions.map((s) => ({
      id: s.id,
      dayOfWeek: s.dayOfWeek,
      weeks: new Set(s.weeks),
      mode: s.startSlot !== undefined ? 'slot' : 'time',
      startSlot: s.startSlot ?? 1,
      endSlot: s.endSlot ?? s.startSlot ?? 2,
      startTime: s.startTime ?? '08:00',
      endTime: s.endTime ?? '09:40',
      location: s.location,
    }))
    : [{
      dayOfWeek: 1,
      weeks: new Set(Array.from({ length: Math.min(totalWeeks, 16) }, (_, i) => i + 1)),
      mode: 'slot',
      startSlot: 1,
      endSlot: 2,
      startTime: '08:00',
      endTime: '09:40',
      location: '',
    }];

  const sessionsWrap = el(doc, 'div', 'mtj-tt-sessions-wrap');
  const sessionsHead = el(doc, 'div', 'mtj-row-wrap');
  sessionsHead.style.justifyContent = 'space-between';
  sessionsHead.append(el(doc, 'strong', '', dict['ui.tt.sessionsHeading']));
  const addSesBtn = el(doc, 'button', 'mtj-btn sm soft', dict['ui.tt.addSessionBtn']);
  addSesBtn.type = 'button';
  sessionsHead.append(addSesBtn);
  const sessionsList = el(doc, 'div', 'mtj-tt-sessions-list');
  sessionsWrap.append(sessionsHead, sessionsList);
  form.append(sessionsWrap);

  const renderSessions = () => {
    sessionsList.replaceChildren();
    drafts.forEach((ds, idx) => {
      const box = el(doc, 'div', 'mtj-tt-session-box');
      const row1 = el(doc, 'div', 'mtj-form-grid');

      const daySel = el(doc, 'select', 'mtj-select');
      for (let d = 1; d <= 7; d++) {
        const o = el(doc, 'option', '', isoWeekdayZhUi(d, dict));
        o.value = String(d);
        daySel.append(o);
      }
      daySel.value = String(ds.dayOfWeek);
      daySel.addEventListener('change', () => { ds.dayOfWeek = Number(daySel.value); }, { signal });

      const locInput = el(doc, 'input', 'mtj-input');
      locInput.placeholder = dict['ui.tt.locPlaceholder'];
      locInput.value = ds.location;
      locInput.addEventListener('input', () => { ds.location = locInput.value; }, { signal });

      const modeSel = el(doc, 'select', 'mtj-select');
      const m1 = el(doc, 'option', '', dict['ui.tt.modeSlot']);
      m1.value = 'slot';
      const m2 = el(doc, 'option', '', dict['ui.tt.modeTime']);
      m2.value = 'time';
      modeSel.append(m1, m2);
      modeSel.value = ds.mode;
      modeSel.addEventListener('change', () => { ds.mode = modeSel.value as 'slot' | 'time'; renderSessions(); }, { signal });

      const timeBox = el(doc, 'div', 'mtj-row-wrap');
      if (ds.mode === 'slot') {
        const s1 = el(doc, 'input', 'mtj-input');
        s1.type = 'number'; s1.min = '1'; s1.max = '20'; s1.style.width = '72px';
        s1.value = String(ds.startSlot);
        s1.addEventListener('change', () => { ds.startSlot = Math.max(1, Number(s1.value) || 1); }, { signal });
        const s2 = el(doc, 'input', 'mtj-input');
        s2.type = 'number'; s2.min = '1'; s2.max = '20'; s2.style.width = '72px';
        s2.value = String(ds.endSlot);
        s2.addEventListener('change', () => { ds.endSlot = Math.max(ds.startSlot, Number(s2.value) || ds.startSlot); }, { signal });
        const tpl = dict['ui.tt.slotRangeInline'];
        const parts = tpl.split(/(\{start\}|\{end\})/);
        for (const p of parts) {
          if (p === '{start}') timeBox.append(s1);
          else if (p === '{end}') timeBox.append(s2);
          else if (p.trim()) timeBox.append(el(doc, 'span', 'mtj-mini-item-meta', p.trim()));
        }
      } else {
        const t1 = el(doc, 'input', 'mtj-input');
        t1.type = 'time'; t1.style.width = '112px'; t1.value = ds.startTime;
        t1.addEventListener('change', () => { ds.startTime = t1.value; }, { signal });
        const t2 = el(doc, 'input', 'mtj-input');
        t2.type = 'time'; t2.style.width = '112px'; t2.value = ds.endTime;
        t2.addEventListener('change', () => { ds.endTime = t2.value; }, { signal });
        timeBox.append(t1, el(doc, 'span', 'mtj-mini-item-meta', '–'), t2);
      }

      row1.append(
        makeField(dict['ui.tt.fieldWeekday'], daySel),
        makeField(dict['ui.tt.fieldLocation'], locInput),
        makeField(dict['ui.tt.fieldTimeMode'], modeSel),
        makeField(ds.mode === 'slot' ? dict['ui.tt.fieldSlotRange'] : dict['ui.tt.fieldTimeRange'], timeBox),
      );

      const weeksWrap = el(doc, 'div', 'mtj-tt-weeks-editor');
      const presetRow = el(doc, 'div', 'mtj-row-wrap');
      presetRow.append(el(doc, 'span', 'mtj-mini-item-meta', fmtUi(dict['ui.tt.weeksSelected'], {
        weeks: formatWeeksUi([...ds.weeks], dict) || dict['ui.tt.weeksNone'],
      })));
      const setPreset = (fn: (w: number) => boolean) => {
        ds.weeks = new Set(Array.from({ length: totalWeeks }, (_, i) => i + 1).filter(fn));
        renderSessions();
      };
      for (const [lbl, fn] of [
        [dict['ui.tt.presetAll'], () => true],
        ['1-16', (w: number) => w <= 16],
        [dict['ui.tt.presetOdd'], (w: number) => w % 2 === 1],
        [dict['ui.tt.presetEven'], (w: number) => w % 2 === 0],
      ] as const) {
        const pb = el(doc, 'button', 'mtj-btn sm soft', lbl);
        pb.type = 'button';
        pb.addEventListener('click', () => setPreset(fn), { signal });
        presetRow.append(pb);
      }
      if (drafts.length > 1) {
        const rmBtn = el(doc, 'button', 'mtj-btn sm danger', dict['ui.tt.removeSessionBtn']);
        rmBtn.type = 'button';
        rmBtn.addEventListener('click', () => { drafts.splice(idx, 1); renderSessions(); }, { signal });
        presetRow.append(rmBtn);
      }

      const pillsGrid = el(doc, 'div', 'mtj-tt-week-pills');
      for (let w = 1; w <= totalWeeks; w++) {
        const wb = el(doc, 'button', ds.weeks.has(w) ? 'mtj-tt-wk-btn active' : 'mtj-tt-wk-btn', String(w));
        wb.type = 'button';
        wb.addEventListener('click', () => {
          if (ds.weeks.has(w)) ds.weeks.delete(w);
          else ds.weeks.add(w);
          renderSessions();
        }, { signal });
        pillsGrid.append(wb);
      }
      weeksWrap.append(presetRow, pillsGrid);
      box.append(row1, weeksWrap);
      sessionsList.append(box);
    });
  };

  addSesBtn.addEventListener('click', () => {
    drafts.push({
      dayOfWeek: 3,
      weeks: new Set(Array.from({ length: Math.min(totalWeeks, 16) }, (_, i) => i + 1)),
      mode: 'slot',
      startSlot: 3,
      endSlot: 4,
      startTime: '10:00',
      endTime: '11:40',
      location: drafts[0]?.location ?? '',
    });
    renderSessions();
  }, { signal });
  renderSessions();

  const errorBox = el(doc, 'p', 'mtj-modal-error');
  errorBox.hidden = true;
  form.append(errorBox);

  const foot = el(doc, 'div', 'mtj-modal-foot');
  const cancelBtn = el(doc, 'button', 'mtj-btn soft', dict['ui.btn.cancel']);
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', close, { signal });
  const submitBtn = el(doc, 'button', 'mtj-btn primary', dict['ui.tt.saveCourseBtn']);
  submitBtn.type = 'submit';
  foot.append(cancelBtn, submitBtn);
  form.append(foot);

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errorBox.hidden = true;
    submitBtn.disabled = true;
    try {
      const sessions = drafts.map((ds) => {
        const weeks = [...ds.weeks].sort((a, b) => a - b);
        if (!weeks.length) throw new Error(dict['ui.tt.errWeeksEmpty']);
        return {
          ...(ds.id ? { id: ds.id } : {}),
          dayOfWeek: ds.dayOfWeek,
          weeks,
          ...(ds.mode === 'slot'
            ? { startSlot: ds.startSlot, endSlot: ds.endSlot }
            : { startTime: ds.startTime, endTime: ds.endTime }),
          location: ds.location.trim(),
        };
      });
      const payload: Record<string, unknown> = {
        matchByTitle: !course,
        courses: [{
          ...(course ? { id: course.id } : {}),
          title: titleInput.value.trim(),
          teacher: teacherInput.value.trim(),
          color: selectedColor,
          credits: creditsInput.value.trim() ? Number(creditsInput.value) : null,
          note: noteInput.value.trim(),
          sessions,
        }],
      };
      if (!snap.timetable.term) {
        payload.term = {
          name: fmtUi(dict['ui.tt.defaultTermName'], { year: snap.today.slice(0, 4) }),
          startDate: mondayOfWeekUi(snap.today),
          totalWeeks: 20,
        };
      }
      await adapter.mutate('timetable_bulk_upsert', payload);
      if (adapter.signal.aborted) return;
      close();
      await onSaved();
      adapter.toast(course ? dict['ui.tt.courseUpdatedToast'] : dict['ui.tt.courseAddedToast']);
    } catch (error) {
      errorBox.textContent = error instanceof Error ? error.message : String(error);
      errorBox.hidden = false;
    } finally {
      submitBtn.disabled = false;
    }
  }, { signal });

  body.append(form);
  titleInput.focus();
}

export function openOverrideModal(
  container: HTMLElement,
  adapter: JournalAdapter,
  snap: JournalSnapshot,
  onSaved: () => Promise<void>,
  options: {
    override?: TimetableOverride;
    defaultDate?: CivilDate;
    defaultKind?: OverrideKind;
    defaultCourseId?: string;
    defaultSessionId?: string;
    defaultLocation?: string;
  } = {},
) {
  const doc = container.ownerDocument;
  const dict = pickBrowserLocale(adapter.language, snap.localeOverlay);
  const existing = options.override;
  const { body, close, signal } = openModalShell(
    container,
    adapter,
    existing ? dict['ui.tt.overrideModalEditTitle'] : dict['ui.tt.overrideModalAddTitle'],
    false,
    dict['ui.tt.overrideModalSub'],
    dict,
  );

  const form = el(doc, 'form');
  let kind: OverrideKind = existing?.kind ?? options.defaultKind ?? 'modify';
  const kindPicker = el(doc, 'div', 'mtj-kind-picker');
  const kindBtns = new Map<OverrideKind, HTMLButtonElement>();
  for (const k of OVERRIDE_KINDS) {
    const b = el(doc, 'button', 'mtj-kind-btn', overrideLabel(k, dict));
    b.type = 'button';
    kindPicker.append(b);
    kindBtns.set(k, b);
  }
  form.append(kindPicker);

  const grid = el(doc, 'div', 'mtj-form-grid');
  const makeField = (label: string, control: HTMLElement, full = false) => {
    const wrap = el(doc, 'label', full ? 'mtj-field full' : 'mtj-field');
    wrap.append(el(doc, 'span', '', label), control);
    return wrap;
  };

  const dateInput = el(doc, 'input', 'mtj-input');
  dateInput.type = 'date';
  dateInput.required = true;
  dateInput.value = existing?.date ?? options.defaultDate ?? snap.today;

  const courseSel = el(doc, 'select', 'mtj-select');
  const allDayOpt = el(doc, 'option', '', dict['ui.tt.allDayCourses']);
  allDayOpt.value = '';
  courseSel.append(allDayOpt);
  for (const c of snap.timetable.courses.filter((x) => !x.archived)) {
    const o = el(doc, 'option', '', c.title);
    o.value = c.id;
    courseSel.append(o);
  }
  courseSel.value = existing?.courseId ?? options.defaultCourseId ?? '';

  const titleInput = el(doc, 'input', 'mtj-input');
  titleInput.placeholder = dict['ui.tt.extraTitlePlaceholder'];
  titleInput.value = existing?.title ?? '';

  const locInput = el(doc, 'input', 'mtj-input');
  locInput.placeholder = dict['ui.tt.overrideLocPlaceholder'];
  locInput.value = existing?.location ?? options.defaultLocation ?? '';

  const startSlotInput = el(doc, 'input', 'mtj-input');
  startSlotInput.type = 'number'; startSlotInput.min = '1'; startSlotInput.max = '20';
  startSlotInput.placeholder = dict['ui.tt.startSlotPlaceholder'];
  startSlotInput.value = existing?.startSlot !== undefined ? String(existing.startSlot) : '';

  const endSlotInput = el(doc, 'input', 'mtj-input');
  endSlotInput.type = 'number'; endSlotInput.min = '1'; endSlotInput.max = '20';
  endSlotInput.placeholder = dict['ui.tt.endSlotPlaceholder'];
  endSlotInput.value = existing?.endSlot !== undefined ? String(existing.endSlot) : '';

  const startTimeInput = el(doc, 'input', 'mtj-input');
  startTimeInput.type = 'time';
  startTimeInput.value = existing?.startTime ?? '';

  const endTimeInput = el(doc, 'input', 'mtj-input');
  endTimeInput.type = 'time';
  endTimeInput.value = existing?.endTime ?? '';

  const followDowSel = el(doc, 'select', 'mtj-select');
  for (let d = 1; d <= 7; d++) {
    const o = el(doc, 'option', '', fmtUi(dict['ui.tt.followDayOpt'], { day: isoWeekdayZhUi(d, dict) }));
    o.value = String(d);
    followDowSel.append(o);
  }
  followDowSel.value = String(existing?.followDayOfWeek ?? 4);

  const followWeekInput = el(doc, 'input', 'mtj-input');
  followWeekInput.type = 'number';
  followWeekInput.min = '1';
  followWeekInput.max = '30';
  followWeekInput.placeholder = dict['ui.tt.followWeekPlaceholder'];
  followWeekInput.value = existing?.followWeek !== undefined ? String(existing.followWeek) : '';

  const noteInput = el(doc, 'input', 'mtj-input');
  noteInput.placeholder = dict['ui.tt.overrideNotePlaceholder'];
  noteInput.value = existing?.note ?? '';

  const dateWrap = makeField(dict['ui.tt.fieldTargetDate'], dateInput);
  const courseWrap = makeField(dict['ui.tt.fieldTargetCourse'], courseSel);
  const titleWrap = makeField(dict['ui.tt.fieldExtraTitle'], titleInput, true);
  const locWrap = makeField(dict['ui.tt.fieldNewLoc'], locInput, true);
  const sSlotWrap = makeField(dict['ui.tt.fieldStartSlot'], startSlotInput);
  const eSlotWrap = makeField(dict['ui.tt.fieldEndSlot'], endSlotInput);
  const sTimeWrap = makeField(dict['ui.tt.fieldCustomStart'], startTimeInput);
  const eTimeWrap = makeField(dict['ui.tt.fieldCustomEnd'], endTimeInput);
  const swapDowWrap = makeField(dict['ui.tt.fieldFollowDay'], followDowSel);
  const swapWkWrap = makeField(dict['ui.tt.fieldFollowWeek'], followWeekInput);
  const noteWrap = makeField(dict['ui.tt.fieldOverrideNote'], noteInput, true);

  grid.append(dateWrap, courseWrap, titleWrap, locWrap, sSlotWrap, eSlotWrap, sTimeWrap, eTimeWrap, swapDowWrap, swapWkWrap, noteWrap);
  form.append(grid);

  const syncVis = () => {
    for (const [k, btn] of kindBtns) btn.classList.toggle('active', k === kind);
    courseWrap.hidden = kind === 'day_swap' || kind === 'extra';
    titleWrap.hidden = kind !== 'extra';
    locWrap.hidden = kind === 'cancel' || kind === 'day_swap';
    sSlotWrap.hidden = kind === 'cancel' || kind === 'day_swap';
    eSlotWrap.hidden = kind === 'cancel' || kind === 'day_swap';
    sTimeWrap.hidden = kind === 'cancel' || kind === 'day_swap';
    eTimeWrap.hidden = kind === 'cancel' || kind === 'day_swap';
    swapDowWrap.hidden = kind !== 'day_swap';
    swapWkWrap.hidden = kind !== 'day_swap';
  };
  for (const [k, btn] of kindBtns) {
    btn.addEventListener('click', () => { kind = k; syncVis(); }, { signal });
  }
  syncVis();

  const errorBox = el(doc, 'p', 'mtj-modal-error');
  errorBox.hidden = true;
  form.append(errorBox);

  const foot = el(doc, 'div', 'mtj-modal-foot');
  if (existing) {
    const delBtn = el(doc, 'button', 'mtj-btn sm danger', dict['ui.tt.deleteOverrideBtn']);
    delBtn.type = 'button';
    delBtn.addEventListener('click', async () => {
      await adapter.mutate('timetable_override_set', { action: 'delete', id: existing.id });
      if (adapter.signal.aborted) return;
      close();
      await onSaved();
      adapter.toast(dict['ui.tt.deletedOverrideToast']);
    }, { signal });
    foot.append(delBtn);
  }
  const cancelBtn = el(doc, 'button', 'mtj-btn soft', dict['ui.btn.cancel']);
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', close, { signal });
  const submitBtn = el(doc, 'button', 'mtj-btn primary', dict['ui.tt.saveOverrideBtn']);
  submitBtn.type = 'submit';
  foot.append(cancelBtn, submitBtn);
  form.append(foot);

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errorBox.hidden = true;
    submitBtn.disabled = true;
    try {
      const payload: Record<string, unknown> = {
        action: 'upsert',
        ...(existing ? { id: existing.id } : {}),
        date: dateInput.value,
        kind,
        note: noteInput.value.trim(),
      };
      if (kind === 'cancel' || kind === 'modify') {
        if (courseSel.value) payload.courseId = courseSel.value;
        if (options.defaultSessionId && !existing) payload.sessionId = options.defaultSessionId;
      }
      if (kind === 'extra') payload.title = titleInput.value.trim();
      if (kind === 'modify' || kind === 'extra') {
        if (locInput.value.trim() || existing?.location !== undefined) payload.location = locInput.value.trim();
        if (startSlotInput.value) {
          payload.startSlot = Number(startSlotInput.value);
          payload.endSlot = endSlotInput.value ? Number(endSlotInput.value) : Number(startSlotInput.value);
        }
        if (startTimeInput.value && endTimeInput.value) {
          payload.startTime = startTimeInput.value;
          payload.endTime = endTimeInput.value;
        }
      }
      if (kind === 'day_swap') {
        payload.followDayOfWeek = Number(followDowSel.value);
        if (followWeekInput.value) payload.followWeek = Number(followWeekInput.value);
      }
      await adapter.mutate('timetable_override_set', payload);
      if (adapter.signal.aborted) return;
      close();
      await onSaved();
      adapter.toast(dict['ui.tt.savedOverrideToast']);
    } catch (error) {
      errorBox.textContent = error instanceof Error ? error.message : String(error);
      errorBox.hidden = false;
    } finally {
      submitBtn.disabled = false;
    }
  }, { signal });

  body.append(form);
}

export function openTermModal(
  container: HTMLElement,
  adapter: JournalAdapter,
  snap: JournalSnapshot,
  onSaved: () => Promise<void>,
) {
  const doc = container.ownerDocument;
  const dict = pickBrowserLocale(adapter.language, snap.localeOverlay);
  const term = snap.timetable.term;
  const { body, close, signal } = openModalShell(
    container,
    adapter,
    dict['ui.tt.termModalTitle'],
    true,
    dict['ui.tt.termModalSub'],
    dict,
  );

  const form = el(doc, 'form');
  const grid = el(doc, 'div', 'mtj-form-grid');
  const makeField = (label: string, control: HTMLElement, full = false) => {
    const wrap = el(doc, 'label', full ? 'mtj-field full' : 'mtj-field');
    wrap.append(el(doc, 'span', '', label), control);
    return wrap;
  };

  const nameInput = el(doc, 'input', 'mtj-input');
  nameInput.required = true;
  nameInput.value = term?.name ?? fmtUi(dict['ui.tt.defaultTermName'], { year: snap.today.slice(0, 4) });

  const startInput = el(doc, 'input', 'mtj-input');
  startInput.type = 'date';
  startInput.required = true;
  startInput.value = term?.startDate ?? mondayOfWeekUi(snap.today);

  const weeksInput = el(doc, 'input', 'mtj-input');
  weeksInput.type = 'number';
  weeksInput.min = '1';
  weeksInput.max = '30';
  weeksInput.value = String(term?.totalWeeks ?? 20);

  const earlyInput = el(doc, 'input', 'mtj-input');
  earlyInput.type = 'time';
  earlyInput.value = term?.earlyClassCutoff ?? '08:30';

  const profiles: Record<string, ScheduleProfile> = structuredClone(term?.profiles ?? {
    summer: defaultSlotsUi(dict),
    winter: {
      id: 'winter',
      name: dict['ui.tt.profileWinter'],
      slots: [
        { index: 1, startTime: '08:00', endTime: '08:45' },
        { index: 2, startTime: '08:55', endTime: '09:40' },
        { index: 3, startTime: '10:00', endTime: '10:45' },
        { index: 4, startTime: '10:55', endTime: '11:40' },
        { index: 5, startTime: '14:00', endTime: '14:45' },
        { index: 6, startTime: '14:55', endTime: '15:40' },
        { index: 7, startTime: '16:00', endTime: '16:45' },
        { index: 8, startTime: '16:55', endTime: '17:40' },
        { index: 9, startTime: '19:00', endTime: '19:45' },
        { index: 10, startTime: '19:55', endTime: '20:40' },
        { index: 11, startTime: '20:50', endTime: '21:35' },
        { index: 12, startTime: '21:45', endTime: '22:30' },
      ],
    },
  });
  let editProfileId = term?.activeProfileId && profiles[term.activeProfileId]
    ? term.activeProfileId
    : Object.keys(profiles)[0];

  grid.append(
    makeField(dict['ui.tt.fieldTermName'], nameInput, true),
    makeField(dict['ui.tt.fieldTermStart'], startInput),
    makeField(dict['ui.tt.fieldTotalWeeks'], weeksInput),
    makeField(dict['ui.tt.fieldEarlyCutoff'], earlyInput, true),
  );
  form.append(grid);

  const profSection = el(doc, 'div', 'mtj-tt-sessions-wrap');
  const profTabs = el(doc, 'div', 'mtj-row-wrap');
  const slotList = el(doc, 'div', 'mtj-tt-slot-editor');

  const renderProfileEditor = () => {
    profTabs.replaceChildren();
    for (const p of Object.values(profiles)) {
      const btn = el(doc, 'button', p.id === editProfileId ? 'mtj-chip active' : 'mtj-chip', localizeProfileName(p, dict));
      btn.type = 'button';
      btn.addEventListener('click', () => { editProfileId = p.id; renderProfileEditor(); }, { signal });
      profTabs.append(btn);
    }
    const cur = profiles[editProfileId];
    slotList.replaceChildren();
    cur.slots.forEach((slot: TimeSlot, i: number) => {
      const row = el(doc, 'div', 'mtj-tt-slot-row');
      row.append(el(doc, 'span', 'mtj-tt-slot-badge', fmtUi(dict['ui.tt.slotBadge'], { slot: slot.index })));
      const t1 = el(doc, 'input', 'mtj-input');
      t1.type = 'time'; t1.value = slot.startTime;
      t1.addEventListener('change', () => { slot.startTime = t1.value; }, { signal });
      const t2 = el(doc, 'input', 'mtj-input');
      t2.type = 'time'; t2.value = slot.endTime;
      t2.addEventListener('change', () => { slot.endTime = t2.value; }, { signal });
      row.append(t1, el(doc, 'span', 'mtj-mini-item-meta', '–'), t2);
      if (cur.slots.length > 1) {
        const rm = el(doc, 'button', 'mtj-btn sm soft', '×');
        rm.type = 'button';
        rm.addEventListener('click', () => {
          cur.slots.splice(i, 1);
          cur.slots.forEach((s, idx) => { s.index = idx + 1; });
          renderProfileEditor();
        }, { signal });
        row.append(rm);
      }
      slotList.append(row);
    });
    if (cur.slots.length < 20) {
      const addSlot = el(doc, 'button', 'mtj-btn sm soft', dict['ui.tt.addSlotBtn']);
      addSlot.type = 'button';
      addSlot.addEventListener('click', () => {
        cur.slots.push({ index: cur.slots.length + 1, startTime: '21:00', endTime: '21:45' });
        renderProfileEditor();
      }, { signal });
      slotList.append(addSlot);
    }
  };

  profSection.append(el(doc, 'strong', '', dict['ui.tt.profilesHeading']), profTabs, slotList);
  renderProfileEditor();
  form.append(profSection);

  const errorBox = el(doc, 'p', 'mtj-modal-error');
  errorBox.hidden = true;
  form.append(errorBox);

  const foot = el(doc, 'div', 'mtj-modal-foot');
  const cancelBtn = el(doc, 'button', 'mtj-btn soft', dict['ui.btn.cancel']);
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', close, { signal });
  const submitBtn = el(doc, 'button', 'mtj-btn primary', dict['ui.tt.saveTermBtn']);
  submitBtn.type = 'submit';
  foot.append(cancelBtn, submitBtn);
  form.append(foot);

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errorBox.hidden = true;
    submitBtn.disabled = true;
    try {
      await adapter.mutate('timetable_term_set', {
        name: nameInput.value.trim(),
        startDate: startInput.value,
        totalWeeks: Number(weeksInput.value),
        activeProfileId: editProfileId,
        earlyClassCutoff: earlyInput.value,
        profiles: Object.values(profiles),
      });
      if (adapter.signal.aborted) return;
      close();
      await onSaved();
      adapter.toast(dict['ui.tt.savedTermToast']);
    } catch (error) {
      errorBox.textContent = error instanceof Error ? error.message : String(error);
      errorBox.hidden = false;
    } finally {
      submitBtn.disabled = false;
    }
  }, { signal });

  body.append(form);
}

function openCourseListModal(
  container: HTMLElement,
  adapter: JournalAdapter,
  snap: JournalSnapshot,
  onChanged: () => Promise<void>,
) {
  const doc = container.ownerDocument;
  const dict = pickBrowserLocale(adapter.language, snap.localeOverlay);
  const { body, close, signal } = openModalShell(
    container,
    adapter,
    dict['ui.tt.courseListTitle'],
    true,
    dict['ui.tt.courseListSub'],
    dict,
  );
  const list = el(doc, 'div', 'mtj-day-items');
  const courses = snap.timetable.courses.filter((c) => !c.archived);

  if (!courses.length) {
    const empty = el(doc, 'div', 'mtj-empty');
    empty.append(el(doc, 'p', '', dict['ui.tt.courseListEmpty']));
    body.append(empty);
    return;
  }

  for (const c of courses) {
    const row = el(doc, 'div', 'mtj-mini-item');
    const main = el(doc, 'div', 'mtj-mini-item-main');
    const titleLine = el(doc, 'div', 'mtj-row-wrap');
    const badge = el(doc, 'span', 'mtj-un-pill', c.title);
    badge.dataset.tone = c.color;
    titleLine.append(badge);
    if (c.teacher) titleLine.append(el(doc, 'span', 'mtj-mini-item-meta', c.teacher));
    if (c.credits !== undefined) titleLine.append(el(doc, 'span', 'mtj-mini-item-meta', fmtUi(dict['ui.tt.credits'], { credits: c.credits })));
    const desc = c.sessions.map((s) =>
      `${isoWeekdayZhUi(s.dayOfWeek, dict)} ${s.startTime ? `${s.startTime}-${s.endTime}` : formatSlotSpan(s.startSlot ?? 1, s.endSlot, dict)} (${formatWeeksUi(s.weeks, dict)})` +
      (s.location ? ` @${s.location}` : ''),
    ).join(dict['ui.cal.semicolonSep']);
    main.append(titleLine, el(doc, 'div', 'mtj-mini-item-meta', desc));

    const ops = el(doc, 'div', 'mtj-todo-ops');
    const editBtn = el(doc, 'button', 'mtj-icon-btn subtle');
    editBtn.type = 'button';
    editBtn.title = dict['ui.btn.edit'];
    editBtn.setAttribute('aria-label', dict['ui.btn.edit']);
    editBtn.append(svgIcon(doc, 'edit', 14));
    editBtn.addEventListener('click', () => {
      close();
      openCourseModal(container, adapter, snap, onChanged, c);
    }, { signal });
    const delBtn = el(doc, 'button', 'mtj-icon-btn subtle danger');
    delBtn.type = 'button';
    delBtn.title = dict['ui.btn.delete'];
    delBtn.setAttribute('aria-label', dict['ui.btn.delete']);
    delBtn.append(svgIcon(doc, 'trash', 14));
    delBtn.addEventListener('click', async () => {
      if (!await adapter.confirm(
        fmtUi(dict['ui.tt.deleteCourseTitle'], { title: c.title }),
        dict['ui.tt.deleteCourseShortBody'],
        true,
      )) return;
      delBtn.disabled = true;
      try {
        await adapter.mutate('timetable_course_delete', { id: c.id, cascadeTodos: false });
        if (adapter.signal.aborted) return;
        close();
        await onChanged();
        adapter.toast(dict['ui.tt.deletedCourseToast']);
      } catch (e) {
        adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
        delBtn.disabled = false;
      }
    }, { signal });
    ops.append(editBtn, delBtn);
    row.append(main, ops);
    list.append(row);
  }
  body.append(list);
}
