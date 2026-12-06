import type { CalendarDayMeta, CivilDate, FileTodoEntry, Moment, Todo } from '../model.ts';
import {
  computeBirthElapsed, formatBirthdayDisplayTitle, formatLifeElapsedValue, getLifeUnitLabel,
  type LifeElapsedUnit,
} from './birthday-calc.ts';
import {
  formatDateLocale, formatHolidayMastheadPill, formatMonthTitleLocale, formatTimingDisplay,
  isoWeekdayFromDate, localizeCalendarBadge, localizeFestival, localizeHolidayName,
  localizeLunarText, localizeSolarTerm, solarTermSlug,
} from './calendar-locale.ts';
import {
  CALENDAR_LEGEND_KINDS, CALENDAR_STICKER_LEGEND_KINDS, getMarkDef, resolveDayMarks, resolveMomentMarkKind,
} from './calendar-marks.ts';
import { fmtUi, formatTodoRepeatLabel, pickBrowserLocale } from './i18n.ts';
import { calendarMarkSvg, svgIcon, type IconName } from './icons.ts';
import { openMomentModal, openSyncDrawer, openTodoModal } from './modals.ts';
import { openCourseModal, renderTimetableView, type TimetableViewState } from './timetable.ts';
import { courseTitleMapUi, resolveDayUi } from './timetable-calc.ts';
import type { CalendarMonthPayload, CoverPosition, JournalAdapter, JournalSnapshot, MomentCardView } from './types.ts';

const DEFAULT_COVER_POS: CoverPosition = { x: 50, y: 50, zoom: 1 };

function clampCoverPos(pos: Partial<CoverPosition> | undefined, base: CoverPosition = DEFAULT_COVER_POS): CoverPosition {
  const clampNum = (v: unknown, min: number, max: number, fb: number) => {
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n)) return fb;
    return Math.round(Math.min(max, Math.max(min, n)) * 100) / 100;
  };
  return {
    x: clampNum(pos?.x, 0, 100, base.x),
    y: clampNum(pos?.y, 0, 100, base.y),
    zoom: clampNum(pos?.zoom, 1, 2.5, base.zoom),
  };
}

function applyCoverTransform(img: HTMLImageElement, pos: CoverPosition) {
  const p = clampCoverPos(pos);
  img.style.objectPosition = `${p.x}% ${p.y}%`;
  img.style.transformOrigin = `${p.x}% ${p.y}%`;
  img.style.transform = p.zoom > 1 ? `scale(${p.zoom})` : '';
}

/**
 * Turns a list into a clean scrollable container ONLY when its actual rendered
 * content height exceeds CSS max-height (inferred from card height, never item count).
 */
function wrapAdaptiveScrollWell(doc: Document, listEl: HTMLElement, signal: AbortSignal): HTMLElement {
  const wrap = el(doc, 'div', 'mtj-scroll-wrap');
  listEl.classList.add('mtj-scroll-body');
  wrap.append(listEl);

  const syncState = () => {
    if (signal.aborted) return;
    const overflow = listEl.scrollHeight - listEl.clientHeight > 3;
    wrap.classList.toggle('is-scrollable', overflow);
    const atBottom = !overflow || (listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 3);
    wrap.classList.toggle('at-bottom', atBottom);
  };

  listEl.addEventListener('scroll', syncState, { passive: true, signal });
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(syncState);
    ro.observe(listEl);
    signal.addEventListener('abort', () => ro.disconnect(), { once: true });
  }
  const win = doc.defaultView;
  if (win?.requestAnimationFrame) {
    const rafId = win.requestAnimationFrame(syncState);
    signal.addEventListener('abort', () => win.cancelAnimationFrame(rafId), { once: true });
  } else {
    syncState();
  }
  return wrap;
}

function kindLabel(kind: Moment['kind'], dict: Record<string, string>): string {
  return dict[`ui.kind.${kind}`] ?? kind;
}

function freqLabel(freq: string, dict: Record<string, string>): string {
  return dict[`ui.freq.${freq}`] ?? freq;
}

function computeMarginWhisper(snap: JournalSnapshot, language: string, dict: Record<string, string>): string {
  const { todayMeta, moments, timetable, today } = snap;
  if (todayMeta.festivals.length) {
    return fmtUi(dict['ui.whisper.festival'], { name: localizeFestival(todayMeta.festivals[0], language, false) });
  }
  const slug = solarTermSlug(todayMeta.jieQi);
  if (slug && dict[`ui.whisper.term.${slug}`]) {
    return dict[`ui.whisper.term.${slug}`];
  }
  const activeAnn = moments.find((m) => !m.archived && m.kind === 'anniversary' && m.timing.milestones.some((ms) => ms.remaining === 0));
  if (activeAnn) {
    const hit = activeAnn.timing.milestones.find((ms) => ms.remaining === 0)!;
    return fmtUi(dict['ui.whisper.milestone'], { title: activeAnn.title, label: hit.label });
  }
  if (isoWeekdayFromDate(today) === 5) return dict['ui.whisper.friday'];
  if (timetable.term && timetable.tomorrowEarly.earlyClasses.length === 0 && timetable.tomorrowEarly.totalClasses > 0) {
    return dict['ui.whisper.noEarlyClass'];
  }
  return dict['ui.whisper.default'];
}

function iconBtn(
  doc: Document,
  icon: IconName,
  label: string,
  extraCls = '',
  size = 15,
): HTMLButtonElement {
  const btn = el(doc, 'button', extraCls ? `mtj-icon-btn ${extraCls}` : 'mtj-icon-btn');
  btn.type = 'button';
  btn.title = label;
  btn.setAttribute('aria-label', label);
  btn.append(svgIcon(doc, icon, size));
  return btn;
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

function matchesSolarYearlyOnDate(card: MomentCardView, date: CivilDate): boolean {
  if (card.kind !== 'recurring' || card.frequency !== 'yearly') return false;
  const [targetYear, targetMonth, targetDay] = date.split('-').map(Number);
  if (card.birthYear !== undefined && targetYear < card.birthYear) return false;
  if (!card.isBirthday && date < card.date) return false;
  const cardMonth = Number(card.date.slice(5, 7));
  if (targetMonth !== cardMonth) return false;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  return targetDay === Math.min(card.anchorDay, lastDay);
}

function collectDayEntries(snapshot: JournalSnapshot, date: CivilDate, dict: Record<string, string>) {
  const moments: Array<{ card: MomentCardView; reason: string }> = [];
  for (const card of snapshot.moments) {
    if (card.archived) continue;
    if (card.isBirthday && card.kind === 'recurring') {
      if (card.timing.date === date || matchesSolarYearlyOnDate(card, date)) {
        const calText = card.frequency === 'lunar-yearly'
          ? dict['ui.cal.reasonLunarBirthday']
          : dict['ui.cal.reasonSolarBirthday'];
        moments.push({ card, reason: calText });
      }
      continue;
    }
    if (card.date === date) {
      moments.push({
        card,
        reason: card.kind === 'anniversary'
          ? dict['ui.cal.reasonAnnStart']
          : card.startTime
            ? card.startTime + (card.endTime ? '–' + card.endTime : '')
            : kindLabel(card.kind, dict),
      });
      continue;
    }
    if (card.kind === 'recurring' && (card.timing.date === date || matchesSolarYearlyOnDate(card, date))) {
      moments.push({ card, reason: dict['ui.cal.reasonRecurring'] });
      continue;
    }
    if (card.kind === 'anniversary') {
      const ms = card.timing.milestones.find((m) => m.date === date);
      if (ms) moments.push({ card, reason: ms.label });
    }
  }
  const todos = snapshot.todos.filter((t) => t.dueDate === date);
  const fileTodos = snapshot.fileTodos.filter((f) => f.status === 'active' && f.dueDate === date);
  const classes = resolveDayUi(snapshot.timetable, date, dict).items;
  return { moments, todos, fileTodos, classes };
}

export function mountKeepsakeJournal(hostEl: HTMLElement, adapter: JournalAdapter) {
  const doc = hostEl.ownerDocument;
  const root = el(doc, 'div', adapter.mode === 'mobile' ? 'mtj-root mtj-standalone' : 'mtj-root');
  root.dataset.mtjTheme = adapter.getTheme();
  root.dataset.mtjTtGrid = 'on';
  root.style.setProperty('--mtj-scale', '1');

  adapter.onHostThemeChange?.((next) => {
    root.dataset.mtjTheme = next;
  });

  const shell = el(doc, 'div', 'mtj-shell');
  root.append(shell);
  hostEl.replaceChildren(root);

  let snapshot: JournalSnapshot | null = null;
  let calendar: CalendarMonthPayload | null = null;
  const savedTab = adapter.getMemo<string>('activeTab', 'calendar');
  let activeTab: 'calendar' | 'timetable' | 'todos' =
    savedTab === 'timetable' || savedTab === 'todos' ? savedTab : 'calendar';
  let tabAnimate = false;
  let viewYear = new Date().getFullYear();
  let viewMonth = new Date().getMonth() + 1;
  let selectedDate: CivilDate = '';
  const savedMomentFilter = adapter.getMemo<string>('momentFilter', '');
  let momentFilter: '' | Moment['kind'] | 'archived' =
    (['', 'countdown', 'anniversary', 'recurring', 'event', 'archived'] as const).includes(savedMomentFilter as '' | Moment['kind'] | 'archived')
      ? (savedMomentFilter as '' | Moment['kind'] | 'archived')
      : '';
  const savedTodoFilter = adapter.getMemo<string>('todoFilter', 'open');
  let todoFilter: 'open' | 'journal' | 'file' | 'done' | 'traces' =
    (['open', 'journal', 'file', 'done', 'traces'] as const).includes(savedTodoFilter as 'open' | 'journal' | 'file' | 'done' | 'traces')
      ? (savedTodoFilter as 'open' | 'journal' | 'file' | 'done' | 'traces')
      : 'open';
  const savedWeek = adapter.getMemo<number | null>('ttWeek', null);
  const timetableViewState: TimetableViewState = {
    selectedWeek: typeof savedWeek === 'number' && Number.isInteger(savedWeek) && savedWeek >= 1 ? savedWeek : null,
    flipDir: '',
  };
  const savedLifeUnit = adapter.getMemo<string>('lifeUnit', 'day');
  let lifeUnit: LifeElapsedUnit =
    (['day', 'week', 'month', 'year'] as const).includes(savedLifeUnit as LifeElapsedUnit)
      ? (savedLifeUnit as LifeElapsedUnit)
      : 'day';
  let lifeStripUpdaters: Array<() => void> = [];
  let coverUrl: string | null = null;
  let coverImgEl: HTMLImageElement | null = null;
  let loadedCoverRev = '';
  let coverFraming = false;
  let coverDraftPos: CoverPosition = { ...DEFAULT_COVER_POS };
  let coverSaving = false;
  let legendExpanded = Boolean(adapter.getMemo<boolean>('legendExpanded', false));
  let loadedFontRev = '';
  let activeFontFace: FontFace | null = null;
  let fontLoadSeq = 0;
  let refreshSeq = 0;
  const expandedFileIds = new Set<string>();
  let loading = true;
  let loadError = '';
  let renderController = new AbortController();

  const currentDict = () => pickBrowserLocale(adapter.language, snapshot?.localeOverlay);

  const clearFontFace = () => {
    if (activeFontFace && typeof doc.fonts !== 'undefined') {
      try { doc.fonts.delete(activeFontFace); } catch { /* ignore */ }
    }
    activeFontFace = null;
    loadedFontRev = '';
    delete root.dataset.mtjFont;
  };

  const switchTab = (next: 'calendar' | 'timetable' | 'todos') => {
    if (next === activeTab) return;
    activeTab = next;
    tabAnimate = true;
    adapter.setMemo('activeTab', next);
    render();
  };

  adapter.signal.addEventListener('abort', () => {
    renderController.abort();
    clearFontFace();
  }, { once: true });

  function startCoverFraming(initialPos?: CoverPosition) {
    if (!coverUrl || !adapter.admin) return;
    coverDraftPos = clampCoverPos(initialPos ?? snapshot?.cover?.pos);
    coverFraming = true;
    coverSaving = false;
    render();
  }

  async function handleClearCover() {
    if (!adapter.admin || !coverUrl) return;
    const dict = currentDict();
    const ok = await adapter.confirm(
      dict['ui.cover.clearConfirmTitle'],
      dict['ui.cover.clearConfirmBody'],
    );
    if (!ok) return;
    await adapter.admin.clearCoverImage();
    coverFraming = false;
    coverSaving = false;
    coverDraftPos = { ...DEFAULT_COVER_POS };
    loadedCoverRev = '';
    coverUrl = null;
    coverImgEl = null;
    await refreshAll({ reloadCalendar: false });
    adapter.toast(dict['ui.cover.clearedToast']);
  }

  function syncUiVisualPrefs(snap: JournalSnapshot) {
    const rawScale = snap.font?.scale;
    const scale = typeof rawScale === 'number' && Number.isFinite(rawScale)
      ? Math.round(Math.min(1.3, Math.max(0.85, rawScale)) * 100) / 100
      : 1;
    root.style.setProperty('--mtj-scale', String(scale));
    root.dataset.mtjTtGrid = snap.uiPrefs?.timetableGridLines === false ? 'off' : 'on';
  }

  async function syncCoverAsset(snap: JournalSnapshot) {
    const rev = snap.cover?.hasCustom ? (snap.cover.rev || 'custom') : '';
    if (rev === loadedCoverRev) return;
    loadedCoverRev = rev;
    coverUrl = rev ? await adapter.loadCoverUrl(rev) : null;
    if (coverUrl) {
      const img = el(doc, 'img', 'mtj-cover-photo');
      img.src = coverUrl;
      img.alt = currentDict()['ui.cover.alt'];
      img.draggable = false;
      applyCoverTransform(img, coverFraming ? coverDraftPos : clampCoverPos(snap.cover?.pos));
      coverImgEl = img;
    } else {
      coverImgEl = null;
      coverFraming = false;
    }
  }

  async function syncJournalFont(snap: JournalSnapshot) {
    const f = snap.font;
    if (!f || !f.enabled || !f.ready || !f.rev || typeof FontFace === 'undefined' || typeof doc.fonts === 'undefined') {
      clearFontFace();
      return;
    }
    if (f.rev === loadedFontRev && activeFontFace) {
      root.dataset.mtjFont = 'all';
      return;
    }
    const seq = ++fontLoadSeq;
    const buffer = await adapter.loadFontBuffer(f.rev);
    if (adapter.signal.aborted || seq !== fontLoadSeq || !buffer) return;
    try {
      const face = new FontFace('MTJCustomFont', buffer, { display: 'swap' });
      const loaded = await face.load();
      if (adapter.signal.aborted || seq !== fontLoadSeq) return;
      if (activeFontFace) {
        try { doc.fonts.delete(activeFontFace); } catch { /* ignore */ }
      }
      doc.fonts.add(loaded);
      activeFontFace = loaded;
      loadedFontRev = f.rev;
      root.dataset.mtjFont = 'all';
    } catch {
      clearFontFace();
    }
  }

  async function refreshAll(opts: { reloadCalendar?: boolean; skipRender?: boolean } = {}) {
    const seq = ++refreshSeq;
    try {
      const next = await adapter.getState();
      if (adapter.signal.aborted || seq !== refreshSeq) return;
      const firstLoad = !snapshot;
      snapshot = next;
      loadError = '';
      if (firstLoad || !selectedDate) {
        selectedDate = next.today;
        viewYear = Number(next.today.slice(0, 4));
        viewMonth = Number(next.today.slice(5, 7));
      }
      syncUiVisualPrefs(next);
      await syncJournalFont(next);
      if (adapter.signal.aborted || seq !== refreshSeq) return;
      if (!opts.skipRender) {
        await syncCoverAsset(next);
        if (adapter.signal.aborted || seq !== refreshSeq) return;
        if (firstLoad || opts.reloadCalendar || !calendar || calendar.year !== viewYear || calendar.month !== viewMonth) {
          const nextCal = await adapter.getCalendar(viewYear, viewMonth);
          if (adapter.signal.aborted || seq !== refreshSeq) return;
          calendar = nextCal;
        }
      }
    } catch (error) {
      if (seq !== refreshSeq) return;
      loadError = error instanceof Error ? error.message : String(error);
    } finally {
      if (seq === refreshSeq) {
        loading = false;
        if (!adapter.signal.aborted && (!opts.skipRender || !snapshot)) render();
      }
    }
  }

  async function changeMonth(delta: number) {
    let m = viewMonth + delta;
    let y = viewYear;
    if (m < 1) { m = 12; y--; }
    if (m > 12) { m = 1; y++; }
    viewYear = y;
    viewMonth = m;
    try {
      calendar = await adapter.getCalendar(viewYear, viewMonth);
      if (!adapter.signal.aborted) render();
    } catch (error) {
      adapter.toast(error instanceof Error ? error.message : String(error), 'bad');
    }
  }

  async function jumpToday() {
    if (!snapshot) return;
    selectedDate = snapshot.today;
    viewYear = Number(snapshot.today.slice(0, 4));
    viewMonth = Number(snapshot.today.slice(5, 7));
    calendar = await adapter.getCalendar(viewYear, viewMonth);
    if (!adapter.signal.aborted) render();
  }

  function renderMasthead(snap: JournalSnapshot, dict: Record<string, string>, signal: AbortSignal): HTMLElement {
    const header = el(doc, 'header', adapter.mode === 'host' ? 'mtj-masthead is-host' : 'mtj-masthead');

    const openTodosCount = snap.todos.filter((t) => !t.done).length +
      snap.fileTodos.filter((f) => f.status === 'active' && !f.done).length;
    const todayClassesCount = snap.timetable.todaySchedule.items.length;

    const nav = el(doc, 'nav', 'mtj-nav');
    nav.setAttribute('aria-label', dict['ui.nav.mainAria']);

    const calTab = el(doc, 'button', activeTab === 'calendar' ? 'mtj-tab active' : 'mtj-tab');
    calTab.type = 'button';
    calTab.append(svgIcon(doc, 'calendar', 15), el(doc, 'span', '', dict['ui.tab.calendar']));
    calTab.addEventListener('click', () => switchTab('calendar'), { signal });

    const ttTab = el(doc, 'button', activeTab === 'timetable' ? 'mtj-tab active' : 'mtj-tab');
    ttTab.type = 'button';
    ttTab.append(svgIcon(doc, 'timetable', 15), el(doc, 'span', '', dict['ui.tab.timetable']));
    if (todayClassesCount > 0) ttTab.append(el(doc, 'span', 'mtj-count-pill sky', String(todayClassesCount)));
    ttTab.addEventListener('click', () => switchTab('timetable'), { signal });

    const todoTab = el(doc, 'button', activeTab === 'todos' ? 'mtj-tab active' : 'mtj-tab');
    todoTab.type = 'button';
    todoTab.append(svgIcon(doc, 'todo', 15), el(doc, 'span', '', dict['ui.tab.todos']));
    if (openTodosCount > 0) todoTab.append(el(doc, 'span', 'mtj-count-pill', String(openTodosCount)));
    todoTab.addEventListener('click', () => switchTab('todos'), { signal });

    nav.append(calTab, ttTab, todoTab);

    const todayLine = el(doc, 'div', 'mtj-today-line');
    const lunarToday = localizeLunarText(snap.lunar, snap.todayMeta.lunarDay, adapter.language).full;
    const dateParts = [fmtUi(dict['ui.masthead.lunarLine'], {
      date: formatDateLocale(snap.today, adapter.language, dict),
      lunar: lunarToday,
    })];
    if (snap.timetable.termStatus.week) {
      dateParts.push(fmtUi(dict['ui.masthead.weekPill'], { week: snap.timetable.termStatus.week }));
    }
    if (snap.todayMeta.jieQi) {
      dateParts.push(localizeSolarTerm(snap.todayMeta.jieQi, adapter.language, false));
    } else if (snap.todayMeta.festivals.length) {
      dateParts.push(localizeFestival(snap.todayMeta.festivals[0], adapter.language, false));
    }
    todayLine.append(el(doc, 'span', 'mtj-today-text', dateParts.join(' · ')));
    if (snap.todayMeta.holiday) {
      todayLine.append(el(
        doc,
        'span',
        snap.todayMeta.holiday.kind === 'off' ? 'mtj-pill sage' : 'mtj-pill amber',
        formatHolidayMastheadPill(snap.todayMeta.holiday, adapter.language, dict),
      ));
    }

    const actions = el(doc, 'div', 'mtj-actions');
    const hasConflict = snap.conflicts.length > 0;
    const hasSyncErr = Boolean(snap.caldavConfigured && snap.sync.error);
    const caldavSynced = Boolean(snap.caldavConfigured && snap.sync.mode === 'synced');
    const caldavBusy = Boolean(snap.caldavConfigured && (snap.sync.mode === 'pending-sync' || snap.sync.mode === 'syncing'));

    const syncTip = hasConflict
      ? fmtUi(dict['ui.masthead.syncConflictTip'], { count: snap.conflicts.length })
      : hasSyncErr
        ? fmtUi(dict['ui.masthead.syncErrorTip'], { error: snap.sync.error })
        : caldavSynced
          ? dict['ui.masthead.syncReadyTip']
          : caldavBusy
            ? dict['ui.masthead.syncBusyTip']
            : snap.todoFile.readable
              ? dict['ui.masthead.syncIdleWithTodoTip']
              : dict['ui.masthead.syncIdleTip'];

    const syncBtn = el(doc, 'button', hasConflict ? 'mtj-btn soft sm mtj-sync-trigger' : 'mtj-btn icon soft mtj-sync-trigger');
    syncBtn.type = 'button';
    syncBtn.title = syncTip;
    syncBtn.setAttribute('aria-label', syncTip);
    syncBtn.append(svgIcon(doc, 'sliders', 15));
    if (hasConflict || hasSyncErr) {
      syncBtn.append(el(doc, 'span', 'mtj-trigger-dot bad'));
    } else if (caldavSynced) {
      syncBtn.append(el(doc, 'span', 'mtj-trigger-dot ok'));
    } else if (caldavBusy) {
      syncBtn.append(el(doc, 'span', 'mtj-trigger-dot warn'));
    }
    if (hasConflict) {
      syncBtn.append(el(doc, 'span', '', fmtUi(dict['ui.btn.syncConflict'], { count: snap.conflicts.length })));
    }
    syncBtn.addEventListener('click', () => openSyncDrawer(
      root,
      adapter,
      () => snapshot!,
      (opts) => refreshAll(opts),
      startCoverFraming,
      hasConflict ? 'sync' : undefined,
    ), { signal });

    if (adapter.mode === 'mobile') {
      const currentTheme = root.dataset.mtjTheme === 'dark' ? 'dark' : 'light';
      const themeBtn = el(doc, 'button', 'mtj-btn icon soft');
      themeBtn.type = 'button';
      themeBtn.title = currentTheme === 'dark' ? dict['ui.theme.toLight'] : dict['ui.theme.toDark'];
      themeBtn.setAttribute('aria-label', themeBtn.title);
      themeBtn.append(svgIcon(doc, currentTheme === 'dark' ? 'sun' : 'moon', 15));
      themeBtn.addEventListener('click', () => {
        const nextTheme = root.dataset.mtjTheme === 'dark' ? 'light' : 'dark';
        root.dataset.mtjTheme = nextTheme;
        adapter.setTheme(nextTheme);
        render();
      }, { signal });
      actions.append(syncBtn, themeBtn);
    } else {
      actions.append(syncBtn);
    }

    const addLabel = activeTab === 'timetable'
      ? dict['ui.btn.addCourse']
      : activeTab === 'todos'
        ? dict['ui.btn.addTodo']
        : dict['ui.btn.addRecord'];
    const addBtn = el(doc, 'button', 'mtj-btn primary sm mtj-masthead-add');
    addBtn.type = 'button';
    addBtn.append(svgIcon(doc, 'plus', 14), el(doc, 'span', '', addLabel));
    addBtn.addEventListener('click', () => {
      if (activeTab === 'todos') {
        openTodoModal(root, adapter, snap, () => refreshAll());
      } else if (activeTab === 'timetable') {
        openCourseModal(root, adapter, snap, () => refreshAll());
      } else {
        openMomentModal(root, adapter, snap, () => refreshAll(), { defaultDate: selectedDate || snap.today });
      }
    }, { signal });

    actions.append(addBtn);

    if (adapter.mode === 'host') {
      const left = el(doc, 'div', 'mtj-masthead-left');
      left.append(nav, todayLine);
      header.append(left, actions);
    } else {
      const brand = el(doc, 'div', 'mtj-brand');
      const titles = el(doc, 'div', 'mtj-title-group');
      titles.append(el(doc, 'h2', 'mtj-title', dict['ui.brand']), todayLine);
      brand.append(titles);
      header.append(brand, nav, actions);
    }
    return header;
  }

  function renderCoverStrip(snap: JournalSnapshot, dict: Record<string, string>, signal: AbortSignal): HTMLElement | null {
    if (!coverUrl) return null;
    const isFraming = Boolean(coverFraming && adapter.admin);
    if (!isFraming && activeTab !== 'calendar') return null;
    const savedPos = clampCoverPos(snap.cover?.pos);
    const activePos = isFraming ? coverDraftPos : savedPos;
    const strip = el(doc, 'section', isFraming ? 'mtj-cover-strip has-photo is-framing' : 'mtj-cover-strip has-photo');

    if (!coverImgEl || coverImgEl.src !== coverUrl) {
      const img = el(doc, 'img', 'mtj-cover-photo');
      img.src = coverUrl;
      img.alt = dict['ui.cover.alt'];
      img.draggable = false;
      coverImgEl = img;
    } else {
      coverImgEl.alt = dict['ui.cover.alt'];
    }
    applyCoverTransform(coverImgEl, activePos);
    const scrim = el(doc, 'div', 'mtj-cover-scrim');
    strip.append(coverImgEl, scrim);

    if (isFraming && coverImgEl) {
      const guide = el(doc, 'div', 'mtj-cover-guide');
      guide.append(el(doc, 'span', 'mtj-cover-guide-tip', dict['ui.cover.guideTip']));
      strip.append(guide);

      const bar = el(doc, 'div', 'mtj-cover-frame-bar');
      bar.addEventListener('pointerdown', (ev) => ev.stopPropagation(), { signal });
      bar.addEventListener('wheel', (ev) => ev.stopPropagation(), { signal });

      const zoomWrap = el(doc, 'div', 'mtj-cover-zoom-wrap');
      const zoomOutBtn = el(doc, 'button', 'mtj-cover-ctrl-btn', '−');
      zoomOutBtn.type = 'button';
      zoomOutBtn.title = dict['ui.cover.zoomOutTip'];

      const zoomRange = el(doc, 'input', 'mtj-cover-zoom-slider');
      zoomRange.type = 'range';
      zoomRange.min = '1';
      zoomRange.max = '2.5';
      zoomRange.step = '0.05';
      zoomRange.value = String(coverDraftPos.zoom);
      zoomRange.setAttribute('aria-label', dict['ui.cover.zoomAria']);

      const zoomInBtn = el(doc, 'button', 'mtj-cover-ctrl-btn', '+');
      zoomInBtn.type = 'button';
      zoomInBtn.title = dict['ui.cover.zoomInTip'];

      const zoomVal = el(doc, 'span', 'mtj-cover-zoom-val', `${Math.round(coverDraftPos.zoom * 100)}%`);

      const syncZoomUi = () => {
        zoomRange.value = String(coverDraftPos.zoom);
        zoomVal.textContent = `${Math.round(coverDraftPos.zoom * 100)}%`;
        zoomOutBtn.disabled = coverSaving || coverDraftPos.zoom <= 1.001;
        zoomInBtn.disabled = coverSaving || coverDraftPos.zoom >= 2.499;
        if (coverImgEl) applyCoverTransform(coverImgEl, coverDraftPos);
      };
      syncZoomUi();

      const setZoom = (nextZoom: number) => {
        coverDraftPos.zoom = Math.round(Math.min(2.5, Math.max(1, nextZoom)) * 100) / 100;
        syncZoomUi();
      };

      zoomRange.addEventListener('input', () => setZoom(Number(zoomRange.value)), { signal });
      zoomOutBtn.addEventListener('click', () => setZoom(coverDraftPos.zoom - 0.1), { signal });
      zoomInBtn.addEventListener('click', () => setZoom(coverDraftPos.zoom + 0.1), { signal });
      zoomWrap.append(zoomOutBtn, zoomRange, zoomInBtn, zoomVal);

      const ops = el(doc, 'div', 'mtj-cover-frame-ops');
      const resetBtn = el(doc, 'button', 'mtj-cover-action', dict['ui.cover.reset']);
      resetBtn.type = 'button';
      resetBtn.disabled = coverSaving;
      resetBtn.addEventListener('click', () => {
        coverDraftPos = { ...DEFAULT_COVER_POS };
        syncZoomUi();
      }, { signal });

      const clearFrameBtn = el(doc, 'button', 'mtj-cover-action danger', dict['ui.cover.clear']);
      clearFrameBtn.type = 'button';
      clearFrameBtn.disabled = coverSaving;
      clearFrameBtn.title = dict['ui.cover.clearTip'];
      clearFrameBtn.addEventListener('click', () => void handleClearCover(), { signal });

      const cancelBtn = el(doc, 'button', 'mtj-cover-action', dict['ui.btn.cancel']);
      cancelBtn.type = 'button';
      cancelBtn.disabled = coverSaving;
      cancelBtn.addEventListener('click', () => {
        coverFraming = false;
        coverSaving = false;
        render();
      }, { signal });

      const saveBtn = el(doc, 'button', 'mtj-cover-action primary', coverSaving ? dict['ui.cover.saving'] : dict['ui.cover.saveChanges']);
      saveBtn.type = 'button';
      saveBtn.disabled = coverSaving;
      saveBtn.addEventListener('click', async () => {
        if (coverSaving) return;
        coverSaving = true;
        saveBtn.disabled = true;
        saveBtn.textContent = dict['ui.cover.saving'];
        try {
          const res = await adapter.admin!.saveCoverPosition(coverDraftPos);
          if (snapshot?.cover) snapshot.cover.pos = res.pos;
          coverFraming = false;
          coverSaving = false;
          render();
          adapter.toast(dict['ui.cover.savedToast']);
        } catch (err) {
          coverSaving = false;
          saveBtn.disabled = false;
          saveBtn.textContent = dict['ui.cover.saveChanges'];
          adapter.toast(err instanceof Error ? err.message : String(err), 'bad');
        }
      }, { signal });

      ops.append(resetBtn, clearFrameBtn, cancelBtn, saveBtn);
      bar.append(zoomWrap, ops);
      strip.append(bar);

      let drag: { id: number; startX: number; startY: number; baseX: number; baseY: number } | null = null;
      strip.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 && ev.pointerType === 'mouse') return;
        ev.preventDefault();
        try { strip.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
        drag = { id: ev.pointerId, startX: ev.clientX, startY: ev.clientY, baseX: coverDraftPos.x, baseY: coverDraftPos.y };
        strip.classList.add('is-dragging');
      }, { signal });

      strip.addEventListener('pointermove', (ev) => {
        if (!drag || ev.pointerId !== drag.id || !coverImgEl) return;
        const rect = strip.getBoundingClientRect();
        const natW = coverImgEl.naturalWidth || 0;
        const natH = coverImgEl.naturalHeight || 0;
        let travelX = rect.width * (coverDraftPos.zoom - 1);
        let travelY = rect.height * (coverDraftPos.zoom - 1);
        if (natW > 0 && natH > 0 && rect.width > 0 && rect.height > 0) {
          const coverScale = Math.max(rect.width / natW, rect.height / natH);
          travelX = Math.max(0, natW * coverScale * coverDraftPos.zoom - rect.width);
          travelY = Math.max(0, natH * coverScale * coverDraftPos.zoom - rect.height);
        } else {
          travelX = Math.max(travelX, rect.width * 0.5, 120);
          travelY = Math.max(travelY, rect.height * 1.2, 120);
        }
        const dx = ev.clientX - drag.startX;
        const dy = ev.clientY - drag.startY;
        if (travelX > 1) {
          coverDraftPos.x = Math.round(Math.min(100, Math.max(0, drag.baseX - (dx / travelX) * 100)) * 100) / 100;
        }
        if (travelY > 1) {
          coverDraftPos.y = Math.round(Math.min(100, Math.max(0, drag.baseY - (dy / travelY) * 100)) * 100) / 100;
        }
        applyCoverTransform(coverImgEl, coverDraftPos);
      }, { signal });

      const stopDrag = (ev: PointerEvent) => {
        if (!drag || ev.pointerId !== drag.id) return;
        drag = null;
        strip.classList.remove('is-dragging');
      };
      strip.addEventListener('pointerup', stopDrag, { signal });
      strip.addEventListener('pointercancel', stopDrag, { signal });

      strip.addEventListener('wheel', (ev) => {
        ev.preventDefault();
        setZoom(coverDraftPos.zoom + (ev.deltaY < 0 ? 0.1 : -0.1));
      }, { passive: false, signal });

      return strip;
    }

    const inner = el(doc, 'div', 'mtj-cover-inner');
    const left = el(doc, 'div', 'mtj-cover-whisper', computeMarginWhisper(snap, adapter.language, dict));
    inner.append(left);

    if (adapter.admin) {
      const actionGroup = el(doc, 'div', 'mtj-cover-actions');
      const adjustBtn = el(doc, 'button', 'mtj-cover-action icon-only');
      adjustBtn.type = 'button';
      adjustBtn.title = dict['ui.cover.adjustTip'];
      adjustBtn.setAttribute('aria-label', dict['ui.cover.adjust']);
      adjustBtn.append(svgIcon(doc, 'sliders', 14));
      adjustBtn.addEventListener('click', () => startCoverFraming(), { signal });

      const coverBtn = el(doc, 'button', 'mtj-cover-action icon-only');
      coverBtn.type = 'button';
      coverBtn.title = dict['ui.cover.pickTip'];
      coverBtn.setAttribute('aria-label', dict['ui.cover.change']);
      coverBtn.append(svgIcon(doc, 'image', 14));
      coverBtn.addEventListener('click', async () => {
        const picked = await adapter.admin!.pickCoverImage();
        if (!picked) return;
        await adapter.admin!.saveCoverImageConfig(picked);
        await adapter.admin!.saveCoverPosition(DEFAULT_COVER_POS);
        loadedCoverRev = '';
        coverDraftPos = { ...DEFAULT_COVER_POS };
        coverFraming = true;
        await refreshAll({ reloadCalendar: false });
        adapter.toast(dict['ui.cover.importedToast']);
      }, { signal });

      const clearBtn = el(doc, 'button', 'mtj-cover-action icon-only danger');
      clearBtn.type = 'button';
      clearBtn.title = dict['ui.cover.clearTip'];
      clearBtn.setAttribute('aria-label', dict['ui.cover.clear']);
      clearBtn.append(svgIcon(doc, 'trash', 14));
      clearBtn.addEventListener('click', () => void handleClearCover(), { signal });

      actionGroup.append(adjustBtn, coverBtn, clearBtn);
      inner.append(actionGroup);
    }
    strip.append(inner);
    return strip;
  }

  function renderBirthElapsedStrip(
    card: MomentCardView,
    today: CivilDate,
    dict: Record<string, string>,
    signal: AbortSignal,
    compact = false,
  ): HTMLElement | null {
    if (!card.isBirthday || card.birthYear === undefined) return null;
    const initialVals = computeBirthElapsed(card.date, today, new Date());
    if (!initialVals) return null;

    const strip = el(doc, 'div', compact ? 'mtj-life-strip compact' : 'mtj-life-strip');
    const textWrap = el(doc, 'div', 'mtj-life-readout');
    textWrap.append(svgIcon(doc, 'sparkle', compact ? 12 : 14));
    const valueEl = el(doc, 'span', 'mtj-life-val');
    textWrap.append(el(doc, 'span', 'mtj-life-prefix', dict['ui.life.prefix']), valueEl);

    const units = el(doc, 'div', 'mtj-life-units');
    const unitButtons = new Map<LifeElapsedUnit, HTMLButtonElement>();
    const paint = () => {
      const vals = computeBirthElapsed(card.date, today, new Date()) ?? initialVals;
      valueEl.textContent = formatLifeElapsedValue(vals, lifeUnit, dict);
      for (const [u, btn] of unitButtons) btn.classList.toggle('active', u === lifeUnit);
    };

    for (const u of ['day', 'week', 'month', 'year'] as const) {
      const ul = getLifeUnitLabel(u, dict);
      const btn = el(doc, 'button', 'mtj-life-unit-btn', ul.chip);
      btn.type = 'button';
      btn.title = fmtUi(dict['ui.life.unitTip'], { unit: ul.suffix });
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (lifeUnit === u) return;
        lifeUnit = u;
        adapter.setMemo('lifeUnit', u);
        for (const update of lifeStripUpdaters) update();
      }, { signal });
      unitButtons.set(u, btn);
      units.append(btn);
    }

    paint();
    lifeStripUpdaters.push(paint);
    strip.append(textWrap, units);
    return strip;
  }

  function renderHeroStrip(snap: JournalSnapshot, dict: Record<string, string>, signal: AbortSignal): HTMLElement | null {
    const active = snap.moments.filter((c) => !c.archived);

    const anniversary = active
      .filter((c) => c.kind === 'anniversary' && c.pinned)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ??
      active.find((c) => c.kind === 'anniversary');

    const upcoming = active
      .filter((c) => c.kind !== 'anniversary' && c.pinned)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ??
      active
        .filter((c) => c.kind !== 'anniversary' && (c.kind === 'countdown' || c.timing.remaining >= 0))
        .sort((a, b) => a.timing.remaining - b.timing.remaining)[0];

    if (!anniversary && !upcoming) return null;

    const cards: HTMLElement[] = [];

    if (anniversary) {
      const annCard = el(doc, 'div', 'mtj-hero-card anniversary');
      const annSeal = el(doc, 'button', 'mtj-seal-wrap mtj-seal-btn');
      annSeal.type = 'button';
      annSeal.title = dict['ui.hero.sealTip'];
      annSeal.setAttribute('aria-label', dict['ui.hero.sealTip']);
      annSeal.append(svgIcon(doc, 'seal', 38));

      const stampMemoKey = `waxStamp:${snap.today}`;
      let stampCount = adapter.getMemo<number>(stampMemoKey, 0);
      const stampBadge = el(doc, 'span', 'mtj-wax-postmark');
      const syncStampBadge = (animate: boolean) => {
        if (stampCount <= 0) {
          stampBadge.hidden = true;
          return;
        }
        stampBadge.hidden = false;
        const md = snap.today.slice(5).replace('-', '.');
        stampBadge.textContent = stampCount > 1
          ? fmtUi(dict['ui.hero.stampedMulti'], { md, count: stampCount })
          : fmtUi(dict['ui.hero.stamped'], { md });
        if (animate) {
          stampBadge.classList.remove('pop');
          void stampBadge.offsetWidth;
          stampBadge.classList.add('pop');
        }
      };
      syncStampBadge(false);

      annSeal.addEventListener('click', () => {
        stampCount += 1;
        adapter.setMemo(stampMemoKey, stampCount);
        annSeal.classList.remove('stamped');
        void annSeal.offsetWidth;
        annSeal.classList.add('stamped');
        syncStampBadge(true);
        adapter.toast(fmtUi(dict['ui.hero.stampToastAnn'], {
          title: anniversary.title,
          label: formatTimingDisplay(anniversary, dict),
        }));
      }, { signal });

      const annBody = el(doc, 'div', 'mtj-hero-body');
      const annLabelRow = el(doc, 'div', 'mtj-hero-label-row');
      const nextMs = anniversary.timing.milestones[0];
      annLabelRow.append(el(doc, 'p', 'mtj-hero-label', fmtUi(dict['ui.hero.annLabelDate'], { date: anniversary.date })), stampBadge);
      const annSubText = nextMs
        ? (nextMs.remaining === 0
          ? fmtUi(dict['ui.hero.nextMilestoneToday'], { label: nextMs.label })
          : fmtUi(dict['ui.hero.nextMilestoneDays'], { label: nextMs.label, days: nextMs.remaining }))
        : (anniversary.note ? anniversary.note.replace(/\s+/g, ' ').slice(0, 48) : '');
      annBody.append(annLabelRow, el(doc, 'h3', 'mtj-hero-title', anniversary.title));
      if (annSubText) annBody.append(el(doc, 'p', 'mtj-hero-sub', annSubText));

      const metric = el(doc, 'div', 'mtj-hero-metric');
      metric.append(
        el(doc, 'div', 'mtj-hero-number', formatTimingDisplay(anniversary, dict)),
        el(doc, 'div', 'mtj-hero-unit', dict['ui.hero.annUnit']),
      );
      annCard.append(annSeal, annBody, metric);
      cards.push(annCard);
    }

    if (upcoming) {
      const nextCard = el(doc, 'div', 'mtj-hero-card countdown');
      const nextSeal = el(doc, 'div', 'mtj-seal-wrap');
      const upcomingMark = resolveMomentMarkKind(upcoming);
      nextSeal.append(calendarMarkSvg(doc, upcomingMark, 30));
      const nextBody = el(doc, 'div', 'mtj-hero-body');
      const subParts = [upcoming.timing.date];
      if (upcoming.startTime) subParts.push(upcoming.startTime + (upcoming.endTime ? '–' + upcoming.endTime : ''));
      if (upcoming.progress.total) {
        subParts.push(fmtUi(dict['ui.hero.linkedProgress'], {
          completed: upcoming.progress.completed,
          total: upcoming.progress.total,
        }));
      }
      const heroKindLabel = upcomingMark === 'birthday' ? dict['ui.mark.birthday'] : kindLabel(upcoming.kind, dict);
      nextBody.append(
        el(doc, 'p', 'mtj-hero-label', fmtUi(dict['ui.hero.nextLabel'], { kind: heroKindLabel })),
        el(doc, 'h3', 'mtj-hero-title', formatBirthdayDisplayTitle(upcoming, undefined, dict)),
        el(doc, 'p', 'mtj-hero-sub', subParts.join(' · ')),
      );
      const heroLife = renderBirthElapsedStrip(upcoming, snap.today, dict, signal, true);
      if (heroLife) nextBody.append(heroLife);
      const metric = el(doc, 'div', 'mtj-hero-metric');
      metric.append(el(doc, 'div', 'mtj-hero-number', formatTimingDisplay(upcoming, dict)));
      if (upcoming.timing.remaining <= 0) {
        metric.append(el(doc, 'div', 'mtj-hero-unit', upcoming.timing.remaining < 0
          ? dict['ui.hero.unitOverdue']
          : dict['ui.hero.unitToday']));
      }
      nextCard.append(nextSeal, nextBody, metric);
      cards.push(nextCard);
    }

    const grid = el(doc, 'section', cards.length === 1 ? 'mtj-hero-grid single' : 'mtj-hero-grid');
    for (const c of cards) grid.append(c);
    return grid;
  }

  function renderCalendarBoard(
    snap: JournalSnapshot,
    cal: CalendarMonthPayload,
    dict: Record<string, string>,
    signal: AbortSignal,
  ): HTMLElement {
    const sheet = el(doc, 'section', 'mtj-paper-sheet');
    const head = el(doc, 'div', 'mtj-cal-header');
    const nav = el(doc, 'div', 'mtj-cal-nav');

    const prevBtn = el(doc, 'button', 'mtj-btn icon soft');
    prevBtn.type = 'button';
    prevBtn.setAttribute('aria-label', dict['ui.cal.prevMonthAria']);
    prevBtn.append(svgIcon(doc, 'chevronLeft', 15));
    prevBtn.addEventListener('click', () => void changeMonth(-1), { signal });

    const nextBtn = el(doc, 'button', 'mtj-btn icon soft');
    nextBtn.type = 'button';
    nextBtn.setAttribute('aria-label', dict['ui.cal.nextMonthAria']);
    nextBtn.append(svgIcon(doc, 'chevronRight', 15));
    nextBtn.addEventListener('click', () => void changeMonth(1), { signal });

    const todayBtn = el(doc, 'button', 'mtj-btn sm soft', dict['ui.btn.today']);
    todayBtn.type = 'button';
    todayBtn.addEventListener('click', () => void jumpToday(), { signal });

    nav.append(prevBtn, el(doc, 'h3', 'mtj-cal-month', formatMonthTitleLocale(cal.year, cal.month, adapter.language)), nextBtn);
    head.append(nav, todayBtn);
    sheet.append(head);

    const weekdays = el(doc, 'div', 'mtj-weekdays');
    for (let d = 1; d <= 7; d++) weekdays.append(el(doc, 'span', '', dict[`ui.weekday.short.${d}`]));
    sheet.append(weekdays);

    const grid = el(doc, 'div', 'mtj-cal-grid');
    const monthPrefix = `${cal.year}-${String(cal.month).padStart(2, '0')}-`;

    for (const dayMeta of cal.days) {
      const [y, m, d] = dayMeta.date.split('-').map(Number);
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      const outside = !dayMeta.date.startsWith(monthPrefix);
      const isToday = dayMeta.date === snap.today;
      const isSelected = dayMeta.date === selectedDate;
      const entries = collectDayEntries(snap, dayMeta.date, dict);
      const marks = resolveDayMarks(entries, dict);
      const classes = ['mtj-day'];
      if (outside) classes.push('outside');
      if (dow === 0 || dow === 6) classes.push('weekend');
      if (isToday) classes.push('today');
      if (isSelected) classes.push('selected');
      if (marks.length) classes.push('has-marks');
      if (dayMeta.holiday?.kind === 'off') classes.push('off-day');
      if (dayMeta.holiday?.kind === 'work') classes.push('work-day');

      const cell = el(doc, 'button', classes.join(' '));
      cell.type = 'button';
      const ariaKinds = marks.length ? ' · ' + marks.map((mk) => mk.label).join(dict['ui.cal.listSep']) : '';
      const localizedLunar = localizeLunarText(dayMeta.lunarFull, dayMeta.lunarDay, adapter.language).full;
      cell.setAttribute('aria-label', fmtUi(dict['ui.cal.cellAria'], {
        date: dayMeta.date,
        lunar: localizedLunar,
        kinds: ariaKinds,
      }));

      if (dayMeta.holiday) {
        cell.append(el(
          doc,
          'span',
          'mtj-day-flag ' + dayMeta.holiday.kind,
          dayMeta.holiday.kind === 'off' ? dict['ui.cal.flagOff'] : dict['ui.cal.flagWork'],
        ));
      }
      cell.append(el(doc, 'span', 'mtj-day-num', String(d)));
      cell.append(el(doc, 'span', 'mtj-day-sub ' + dayMeta.badgeTone, localizeCalendarBadge(dayMeta, adapter.language)));

      const markTray = el(doc, 'span', 'mtj-day-marks');
      for (const mk of marks.slice(0, 4)) {
        const badge = el(doc, 'span', 'mtj-day-mark');
        badge.dataset.kind = mk.kind;
        badge.dataset.tone = mk.tone;
        badge.title = mk.tooltip;
        badge.append(calendarMarkSvg(doc, mk.kind, 14));
        markTray.append(badge);
      }
      if (marks.length > 4) {
        const extra = marks.slice(4);
        const more = el(doc, 'span', 'mtj-day-mark-more', `+${extra.length}`);
        more.title = extra.map((mk) => mk.tooltip).join(dict['ui.cal.semicolonSep']);
        markTray.append(more);
      }
      cell.append(markTray);

      cell.addEventListener('click', () => {
        selectedDate = dayMeta.date;
        if (outside) {
          viewYear = y;
          viewMonth = m;
          void adapter.getCalendar(viewYear, viewMonth).then((nextCal) => {
            calendar = nextCal;
            if (!adapter.signal.aborted) render();
          });
        } else {
          render();
        }
      }, { signal });
      grid.append(cell);
    }
    sheet.append(grid);

    // Essential calendar icon legend kept clean & quiet at the bottom of the calendar
    const legendBar = el(doc, 'div', 'mtj-cal-legend-bar');
    const primaryLegend = el(doc, 'div', 'mtj-cal-legend');
    const appendLegendItem = (target: HTMLElement, kind: (typeof CALENDAR_LEGEND_KINDS)[number] | (typeof CALENDAR_STICKER_LEGEND_KINDS)[number]) => {
      const def = getMarkDef(kind, dict);
      const item = el(doc, 'span', 'mtj-legend-item');
      item.title = def.label;
      const iconWrap = el(doc, 'span', 'mtj-day-mark');
      iconWrap.dataset.tone = def.tone;
      iconWrap.dataset.kind = kind;
      iconWrap.append(calendarMarkSvg(doc, kind, 13));
      item.append(iconWrap, el(doc, 'span', '', def.shortLabel));
      target.append(item);
    };
    for (const kind of CALENDAR_LEGEND_KINDS) appendLegendItem(primaryLegend, kind);

    const offLegend = el(doc, 'span', 'mtj-legend-item mtj-legend-flag');
    offLegend.append(el(doc, 'span', 'mtj-legend-flag-badge off', dict['ui.cal.flagOff']), el(doc, 'span', '', dict['ui.cal.legendFlagOff']));
    const workLegend = el(doc, 'span', 'mtj-legend-item mtj-legend-flag');
    workLegend.append(el(doc, 'span', 'mtj-legend-flag-badge work', dict['ui.cal.flagWork']), el(doc, 'span', '', dict['ui.cal.legendFlagWork']));
    primaryLegend.append(offLegend, workLegend);

    const moreToggle = el(doc, 'button', legendExpanded ? 'mtj-legend-toggle active' : 'mtj-legend-toggle');
    moreToggle.type = 'button';
    moreToggle.title = dict['ui.cal.legendMoreTip'];
    moreToggle.setAttribute('aria-expanded', String(legendExpanded));
    moreToggle.append(svgIcon(doc, 'info', 13), el(doc, 'span', '', dict['ui.cal.legendMore']));
    moreToggle.addEventListener('click', () => {
      legendExpanded = !legendExpanded;
      adapter.setMemo('legendExpanded', legendExpanded);
      render();
    }, { signal });

    const legendTopRow = el(doc, 'div', 'mtj-cal-legend-row');
    legendTopRow.append(primaryLegend, moreToggle);
    legendBar.append(legendTopRow);

    if (legendExpanded) {
      const stickerLegend = el(doc, 'div', 'mtj-cal-legend mtj-cal-legend-extra');
      for (const kind of CALENDAR_STICKER_LEGEND_KINDS) appendLegendItem(stickerLegend, kind);
      legendBar.append(stickerLegend);
    }

    sheet.append(legendBar);
    return sheet;
  }

  function renderSelectedDayPanel(
    snap: JournalSnapshot,
    cal: CalendarMonthPayload,
    dict: Record<string, string>,
    signal: AbortSignal,
  ): HTMLElement {
    const sheet = el(doc, 'section', 'mtj-paper-sheet');
    const date = selectedDate || snap.today;
    const meta: CalendarDayMeta | undefined = cal.days.find((d) => d.date === date) ?? (date === snap.today ? snap.todayMeta : undefined);

    const head = el(doc, 'div', 'mtj-day-detail-head');
    const left = el(doc, 'div');
    let subLunarText = '';
    if (meta) {
      const lunarFull = localizeLunarText(meta.lunarFull, meta.lunarDay, adapter.language).full;
      subLunarText = meta.jieQi
        ? fmtUi(dict['ui.cal.dayLunarTermSub'], { lunar: lunarFull, term: localizeSolarTerm(meta.jieQi, adapter.language, false) })
        : fmtUi(dict['ui.cal.dayLunarSub'], { lunar: lunarFull });
    }
    left.append(
      el(doc, 'h3', 'mtj-day-detail-title', formatDateLocale(date, adapter.language, dict)),
      el(doc, 'p', 'mtj-day-detail-sub', subLunarText),
    );
    const addDayBtn = iconBtn(doc, 'plus', dict['ui.cal.logThisDay'], 'soft', 15);
    addDayBtn.addEventListener('click', () => openMomentModal(root, adapter, snap, () => refreshAll(), { defaultDate: date }), { signal });
    head.append(left, addDayBtn);
    sheet.append(head);

    if (meta && (meta.holiday || meta.festivals.length || meta.jieQi)) {
      const tags = el(doc, 'div', 'mtj-festival-tags');
      if (meta.holiday) {
        const holName = localizeHolidayName(meta.holiday.name, adapter.language);
        tags.append(el(
          doc,
          'span',
          meta.holiday.kind === 'off' ? 'mtj-pill sage' : 'mtj-pill amber',
          meta.holiday.kind === 'off'
            ? fmtUi(dict['ui.cal.holidayOffTag'], { name: holName })
            : fmtUi(dict['ui.cal.holidayWorkTag'], { name: holName }),
        ));
      }
      if (meta.jieQi) {
        tags.append(el(doc, 'span', 'mtj-pill gold', fmtUi(dict['ui.cal.solarTermTag'], { term: localizeSolarTerm(meta.jieQi, adapter.language, false) })));
      }
      for (const f of meta.festivals.slice(0, 3)) {
        tags.append(el(doc, 'span', 'mtj-pill rose', localizeFestival(f, adapter.language, false)));
      }
      sheet.append(tags);
    }

    const entries = collectDayEntries(snap, date, dict);
    const list = el(doc, 'div', 'mtj-day-items');
    for (const { card, reason } of entries.moments) {
      const mk = resolveMomentMarkKind(card);
      const def = getMarkDef(mk, dict);
      const row = el(doc, 'div', 'mtj-mini-item ' + card.kind);
      const main = el(doc, 'div', 'mtj-mini-item-main');
      const titleRow = el(doc, 'div', 'mtj-mini-item-title');
      const iconBadge = el(doc, 'span', 'mtj-mini-icon');
      iconBadge.dataset.tone = def.tone;
      iconBadge.append(calendarMarkSvg(doc, mk, 14));
      titleRow.append(iconBadge, el(doc, 'span', '', formatBirthdayDisplayTitle(card, Number(date.slice(0, 4)), dict)));
      main.append(
        titleRow,
        el(doc, 'div', 'mtj-mini-item-meta', reason + (card.tag ? ' · #' + card.tag : '')),
      );
      const editBtn = iconBtn(doc, 'edit', dict['ui.btn.edit'], 'subtle', 14);
      editBtn.addEventListener('click', () => openMomentModal(root, adapter, snap, () => refreshAll(), { card }), { signal });
      row.append(main, editBtn);
      list.append(row);
    }
    for (const cls of entries.classes) {
      const row = el(doc, 'div', 'mtj-mini-item course');
      const main = el(doc, 'div', 'mtj-mini-item-main');
      const timeStr = cls.startTime && cls.endTime
        ? `${cls.startTime}–${cls.endTime}`
        : cls.startSlot
          ? fmtUi(dict['ui.cal.courseSlot'], { slot: cls.startSlot })
          : dict['ui.cal.courseFallback'];
      const titleRow = el(doc, 'div', 'mtj-mini-item-title');
      const iconBadge = el(doc, 'span', 'mtj-mini-icon');
      iconBadge.dataset.tone = 'sky';
      iconBadge.append(calendarMarkSvg(doc, 'course', 14));
      titleRow.append(
        iconBadge,
        el(doc, 'span', '', cls.title + (cls.isExtra ? dict['ui.cal.courseExtraTag'] : cls.isModified ? dict['ui.cal.courseModTag'] : '')),
      );
      main.append(
        titleRow,
        el(doc, 'div', 'mtj-mini-item-meta', [timeStr, cls.location ? '@' + cls.location : '', cls.teacher].filter(Boolean).join(' · ')),
      );
      const jumpBtn = iconBtn(doc, 'external', dict['ui.cal.jumpTimetable'], 'subtle', 14);
      jumpBtn.addEventListener('click', () => switchTab('timetable'), { signal });
      row.append(main, jumpBtn);
      list.append(row);
    }
    for (const todo of entries.todos) {
      const row = el(doc, 'div', `mtj-mini-item todo${todo.done ? ' done' : ''}`);
      const check = renderCheckbox(todo.done, todo.priority === 'high', false, dict, signal, async () => {
        const res = await adapter.mutate('todo_toggle', { id: todo.id, done: !todo.done }) as {
          repeated?: boolean;
          nextDueDate?: string;
        };
        await refreshAll();
        if (res?.repeated && res.nextDueDate) {
          adapter.toast(fmtUi(dict['ui.todo.repeat.advancedToast'], { date: res.nextDueDate }));
        }
      });
      const main = el(doc, 'div', 'mtj-mini-item-main');
      const titleRow = el(doc, 'div', 'mtj-mini-item-title');
      titleRow.append(el(doc, 'span', todo.done ? 'mtj-strike' : '', todo.title));
      const todoMetaBase = todo.note
        ? fmtUi(dict['ui.cal.todoMetaWithNote'], { note: todo.note.replace(/\s+/g, ' ').slice(0, 72) })
        : dict['ui.cal.todoMetaDue'];
      const todoMeta = todo.repeat
        ? `${formatTodoRepeatLabel(todo.repeat, dict)} · ${todoMetaBase}`
        : todoMetaBase;
      main.append(
        titleRow,
        el(doc, 'div', 'mtj-mini-item-meta', todoMeta),
      );
      const editBtn = iconBtn(doc, 'edit', dict['ui.btn.edit'], 'subtle', 14);
      editBtn.addEventListener('click', () => openTodoModal(root, adapter, snap, () => refreshAll(), { todo }), { signal });
      row.append(check, main, editBtn);
      list.append(row);
    }
    for (const ft of entries.fileTodos) {
      const isTrace = ft.status === 'removed_from_file';
      const row = el(doc, 'div', `mtj-mini-item todo${ft.done ? ' done' : ''}`);
      const check = renderCheckbox(ft.done, ft.priority === 'high', isTrace, dict, signal, async () => {
        const res = await adapter.mutate('todo_toggle', { id: ft.id, done: !ft.done }) as {
          fileWritten?: boolean;
          fileNote?: string;
          fileNoteCode?: 'unconfigured' | 'not_found';
        };
        await refreshAll();
        notifyFileTodoToggle(res, !ft.done, dict);
      });
      const main = el(doc, 'div', 'mtj-mini-item-main');
      const titleRow = el(doc, 'div', 'mtj-mini-item-title');
      titleRow.append(el(doc, 'span', ft.done ? 'mtj-strike' : '', ft.title));
      const detailPreview = ft.detail ? ft.detail.replace(/\s+/g, ' ').trim() : '';
      const ftMeta = detailPreview
        ? `${detailPreview.length > 84 ? detailPreview.slice(0, 84) + '…' : detailPreview} · todo.md`
        : (ft.section ? `${ft.section} · todo.md` : dict['ui.cal.fileTodoMetaDate']);
      main.append(
        titleRow,
        el(doc, 'div', 'mtj-mini-item-meta', ftMeta),
      );
      row.append(check, main);
      if (!isTrace) {
        const editBtn = iconBtn(doc, 'fileLink', dict['ui.todo.linkTagBtn'], 'subtle', 14);
        editBtn.addEventListener('click', () => openTodoModal(root, adapter, snap, () => refreshAll(), { fileTodo: ft }), { signal });
        row.append(editBtn);
      }
      list.append(row);
    }

    if (!list.childElementCount) {
      const empty = el(doc, 'div', 'mtj-empty compact');
      empty.append(el(doc, 'p', '', dict['ui.cal.emptyDay']));
      sheet.append(empty);
    } else {
      sheet.append(wrapAdaptiveScrollWell(doc, list, signal));
    }
    return sheet;
  }

  function renderMomentCard(
    snap: JournalSnapshot,
    card: MomentCardView,
    dict: Record<string, string>,
    signal: AbortSignal,
  ): HTMLElement {
    const overdue = card.kind === 'countdown' && card.timing.remaining < 0;
    const article = el(doc, 'article', `mtj-moment-card ${card.kind}${overdue ? ' overdue' : ''}`);

    const top = el(doc, 'div', 'mtj-moment-top');
    const left = el(doc, 'div', 'mtj-moment-main');
    const markKind = resolveMomentMarkKind(card);
    const def = getMarkDef(markKind, dict);

    const titleLine = el(doc, 'div', 'mtj-moment-title-row');
    const kindIcon = el(doc, 'span', 'mtj-mini-icon');
    kindIcon.dataset.tone = def.tone;
    kindIcon.title = def.label;
    kindIcon.append(calendarMarkSvg(doc, markKind, 15));
    titleLine.append(kindIcon, el(doc, 'h4', 'mtj-moment-title', formatBirthdayDisplayTitle(card, undefined, dict)));

    const cardDateText = card.isBirthday && card.birthYear === undefined
      ? (card.frequency === 'lunar-yearly' && card.lunar
        ? fmtUi(dict['ui.moment.birthdayDateLunar'], {
          leap: card.lunar.leap ? dict['ui.moment.lunarLeapPrefix'] : '',
          month: card.lunar.month,
          day: card.lunar.day,
        })
        : fmtUi(dict['ui.moment.birthdayDateSolar'], {
          month: Number(card.date.slice(5, 7)),
          day: Number(card.date.slice(8, 10)),
        }))
      : card.date + (card.startTime ? ' ' + card.startTime + (card.endTime ? '–' + card.endTime : '') : '');

    const metaParts = [cardDateText];
    if (card.kind === 'recurring' && card.frequency) metaParts.push(freqLabel(card.frequency, dict));
    if (card.tag) metaParts.push('#' + card.tag);
    const metaLine = el(doc, 'div', 'mtj-moment-meta', metaParts.join(' · '));

    left.append(titleLine, metaLine);

    const right = el(doc, 'div', 'mtj-moment-side');
    const readout = el(doc, 'div', 'mtj-moment-readout', formatTimingDisplay(card, dict));

    const actions = el(doc, 'div', 'mtj-card-actions');
    const pinBtn = iconBtn(
      doc,
      'pin',
      card.pinned ? dict['ui.moment.unpin'] : dict['ui.moment.pin'],
      card.pinned ? 'active' : '',
      14,
    );
    pinBtn.addEventListener('click', async () => {
      pinBtn.disabled = true;
      try {
        await adapter.mutate('moment_update', { id: card.id, pinned: !card.pinned });
        if (adapter.signal.aborted) return;
        await refreshAll();
      } catch (e) {
        adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
        pinBtn.disabled = false;
      }
    }, { signal });

    const addTodoBtn = iconBtn(doc, 'plus', dict['ui.moment.addTodo'], '', 14);
    addTodoBtn.addEventListener('click', () => openTodoModal(root, adapter, snap, () => refreshAll(), { linkedMomentId: card.id }), { signal });

    const editBtn = iconBtn(doc, 'edit', dict['ui.btn.edit'], '', 14);
    editBtn.addEventListener('click', () => openMomentModal(root, adapter, snap, () => refreshAll(), { card }), { signal });

    const archiveBtn = iconBtn(
      doc,
      card.archived ? 'restore' : 'archive',
      card.archived ? dict['ui.moment.restore'] : dict['ui.moment.archive'],
      '',
      14,
    );
    archiveBtn.addEventListener('click', async () => {
      archiveBtn.disabled = true;
      try {
        await adapter.mutate('moment_update', { id: card.id, archived: !card.archived });
        if (adapter.signal.aborted) return;
        await refreshAll();
        adapter.toast(card.archived ? dict['ui.moment.restoredToast'] : dict['ui.moment.archivedToast']);
      } catch (e) {
        adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
        archiveBtn.disabled = false;
      }
    }, { signal });

    const delBtn = iconBtn(doc, 'trash', dict['ui.btn.delete'], 'danger', 14);
    delBtn.addEventListener('click', async () => {
      const msg = card.progress.total ? dict['ui.moment.deleteBodyLinked'] : dict['ui.moment.deleteBodyPlain'];
      if (!await adapter.confirm(fmtUi(dict['ui.moment.deleteTitle'], { title: card.title }), msg, true)) return;
      delBtn.disabled = true;
      try {
        await adapter.mutate('moment_delete', { id: card.id });
        if (adapter.signal.aborted) return;
        await refreshAll();
        adapter.toast(dict['ui.moment.deletedToast']);
      } catch (e) {
        adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
        delBtn.disabled = false;
      }
    }, { signal });

    actions.append(pinBtn, addTodoBtn, editBtn, archiveBtn, delBtn);
    right.append(readout, actions);
    top.append(left, right);
    article.append(top);

    const lifeStrip = renderBirthElapsedStrip(card, snap.today, dict, signal, false);
    if (lifeStrip) article.append(lifeStrip);

    if (card.note) article.append(el(doc, 'p', 'mtj-moment-note', card.note));

    if (card.timing.milestones.length) {
      const strip = el(doc, 'div', 'mtj-milestone-strip');
      for (const ms of card.timing.milestones) {
        const text = ms.remaining === 0
          ? fmtUi(dict['ui.moment.milestoneToday'], { label: ms.label, date: ms.date })
          : fmtUi(dict['ui.moment.milestoneDays'], { label: ms.label, date: ms.date, days: ms.remaining });
        strip.append(el(doc, 'span', ms.remaining <= 7 ? 'mtj-pill rose' : 'mtj-pill gold', text));
      }
      article.append(strip);
    }

    if (card.progress.total > 0) {
      const prog = el(doc, 'div', 'mtj-progress-wrap');
      const pHead = el(doc, 'div', 'mtj-progress-head');
      pHead.append(
        el(doc, 'span', '', fmtUi(dict['ui.moment.progressLabel'], {
          completed: card.progress.completed,
          total: card.progress.total,
        })),
        el(doc, 'span', '', `${card.progress.percent}%`),
      );
      const track = el(doc, 'div', 'mtj-progress-track');
      const fill = el(doc, 'div', 'mtj-progress-fill');
      fill.style.width = `${card.progress.percent}%`;
      track.append(fill);
      prog.append(pHead, track);
      article.append(prog);
    }

    return article;
  }

  function renderMomentsStream(snap: JournalSnapshot, dict: Record<string, string>, signal: AbortSignal): HTMLElement {
    const sheet = el(doc, 'section', 'mtj-paper-sheet');
    const head = el(doc, 'div', 'mtj-section-head');
    const title = el(doc, 'h3', 'mtj-section-title');
    title.append(svgIcon(doc, 'heart', 16), el(doc, 'span', '', dict['ui.moment.sectionTitle']));

    const filters = el(doc, 'div', 'mtj-filter-row');
    const choices: Array<{ value: '' | Moment['kind'] | 'archived'; label: string }> = [
      { value: '', label: dict['ui.moment.filterAll'] },
      { value: 'anniversary', label: dict['ui.kind.anniversary'] },
      { value: 'countdown', label: dict['ui.kind.countdown'] },
      { value: 'event', label: dict['ui.kind.event'] },
      { value: 'recurring', label: dict['ui.moment.filterRecurring'] },
      { value: 'archived', label: dict['ui.moment.filterArchived'] },
    ];
    for (const c of choices) {
      const chip = el(doc, 'button', momentFilter === c.value ? 'mtj-chip active' : 'mtj-chip', c.label);
      chip.type = 'button';
      chip.addEventListener('click', () => { momentFilter = c.value; adapter.setMemo('momentFilter', c.value); render(); }, { signal });
      filters.append(chip);
    }
    head.append(title, filters);
    sheet.append(head);

    const visible = snap.moments.filter((card) =>
      momentFilter === 'archived' ? card.archived : (!card.archived && (!momentFilter || card.kind === momentFilter)));

    if (!visible.length) {
      const empty = el(doc, 'div', 'mtj-empty compact');
      empty.append(
        el(doc, 'p', '', momentFilter ? dict['ui.moment.emptyFiltered'] : dict['ui.moment.emptyAll']),
      );
      sheet.append(empty);
      return sheet;
    }

    const list = el(doc, 'div', 'mtj-cards-list');
    for (const card of visible) list.append(renderMomentCard(snap, card, dict, signal));
    sheet.append(wrapAdaptiveScrollWell(doc, list, signal));
    return sheet;
  }

  function notifyFileTodoToggle(
    res: { fileWritten?: boolean; fileNote?: string; fileNoteCode?: 'unconfigured' | 'not_found' } | undefined,
    nextDone: boolean,
    dict: Record<string, string>,
  ) {
    if (res?.fileWritten) adapter.toast(dict['ui.todo.fileWrittenToast']);
    else if (res?.fileNoteCode === 'unconfigured') adapter.toast(dict['ui.todo.fileNoteUnconfigured']);
    else if (res?.fileNoteCode === 'not_found') adapter.toast(dict['ui.todo.fileNoteNotFound']);
    else if (res?.fileNote) adapter.toast(res.fileNote);
    else adapter.toast(nextDone ? dict['ui.todo.fileCheckedToast'] : dict['ui.todo.fileReopenedToast']);
  }

  function renderCheckbox(
    checked: boolean,
    high: boolean,
    disabled: boolean,
    dict: Record<string, string>,
    signal: AbortSignal,
    onToggle: () => Promise<void>,
  ): HTMLButtonElement {
    const btn = el(doc, 'button', `mtj-checkbox-btn${checked ? ' checked' : ''}${high ? ' high' : ''}`);
    btn.type = 'button';
    btn.disabled = disabled;
    const tip = checked ? dict['ui.todo.markOpenTip'] : dict['ui.todo.markDoneTip'];
    btn.title = tip;
    btn.setAttribute('aria-label', tip);
    btn.setAttribute('role', 'checkbox');
    btn.setAttribute('aria-checked', String(checked));
    btn.append(svgIcon(doc, 'check', 14));
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try { await onToggle(); }
      catch (e) { adapter.toast(e instanceof Error ? e.message : String(e), 'bad'); btn.disabled = false; }
    }, { signal });
    return btn;
  }

  function renderJournalTodoRow(
    snap: JournalSnapshot,
    todo: Todo,
    momentTitleMap: Map<string, string>,
    courseMap: ReturnType<typeof courseTitleMapUi>,
    dict: Record<string, string>,
    signal: AbortSignal,
    doneHistoryMode = false,
  ): HTMLElement {
    const isRepeatTrace = doneHistoryMode && Boolean(todo.repeat);
    const row = el(doc, 'div', `mtj-todo-row${todo.done || isRepeatTrace ? ' done' : ''}`);
    let leadControl: HTMLElement;
    if (isRepeatTrace) {
      const doneBadge = el(doc, 'span', 'mtj-checkbox-btn checked static');
      doneBadge.title = dict['ui.todo.repeat.completedBadge'];
      doneBadge.setAttribute('aria-label', dict['ui.todo.repeat.completedBadge']);
      doneBadge.append(svgIcon(doc, 'check', 14));
      leadControl = doneBadge;
    } else {
      leadControl = renderCheckbox(todo.done, todo.priority === 'high', false, dict, signal, async () => {
        const res = await adapter.mutate('todo_toggle', { id: todo.id, done: !todo.done }) as {
          repeated?: boolean;
          nextDueDate?: string;
        };
        await refreshAll();
        if (res?.repeated && res.nextDueDate) {
          adapter.toast(fmtUi(dict['ui.todo.repeat.advancedToast'], { date: res.nextDueDate }));
        }
      });
    }

    const body = el(doc, 'div', 'mtj-todo-body');
    body.append(el(doc, 'div', 'mtj-todo-title', todo.title));
    const meta = el(doc, 'div', 'mtj-todo-meta');
    if (todo.priority === 'high') meta.append(el(doc, 'span', 'mtj-pill rose', dict['ui.todo.priority.high']));
    if (todo.repeat) {
      const repTag = el(doc, 'span', 'mtj-repeat-tag');
      repTag.append(svgIcon(doc, 'ribbon', 12), el(doc, 'span', '', formatTodoRepeatLabel(todo.repeat, dict)));
      if (todo.completedCount) {
        repTag.append(el(doc, 'span', 'mtj-repeat-cnt', fmtUi(dict['ui.todo.repeat.count'], { count: todo.completedCount })));
      }
      meta.append(repTag);
    }
    if (todo.dueDate) {
      if (isRepeatTrace) {
        meta.append(el(doc, 'span', 'mtj-meta-txt', fmtUi(dict['ui.todo.repeat.nextDue'], { date: todo.dueDate })));
      } else if (todo.dueDate < snap.today && !todo.done) {
        meta.append(el(doc, 'span', 'mtj-pill amber', fmtUi(dict['ui.todo.duePrefix'], { date: todo.dueDate })));
      } else {
        meta.append(el(doc, 'span', 'mtj-meta-txt', fmtUi(dict['ui.todo.duePrefix'], { date: todo.dueDate })));
      }
    }
    if (todo.linkedMomentId && momentTitleMap.has(todo.linkedMomentId)) {
      meta.append(el(doc, 'span', 'mtj-pill plum', fmtUi(dict['ui.todo.cardPrefix'], { title: momentTitleMap.get(todo.linkedMomentId)! })));
    }
    if (todo.linkedCourseId && courseMap.has(todo.linkedCourseId)) {
      const c = courseMap.get(todo.linkedCourseId)!;
      const cp = el(doc, 'span', 'mtj-un-pill', fmtUi(dict['ui.todo.coursePrefix'], { title: c.title }));
      cp.dataset.tone = c.color;
      meta.append(cp);
    }
    if (todo.priority === 'low') meta.append(el(doc, 'span', 'mtj-meta-txt', dict['ui.todo.priority.low']));
    if ((todo.done || isRepeatTrace) && todo.doneAt) {
      meta.append(el(doc, 'span', 'mtj-meta-txt', fmtUi(dict['ui.todo.doneAt'], { date: todo.doneAt.slice(0, 10) })));
    }
    if (meta.childElementCount) body.append(meta);
    if (todo.note) body.append(el(doc, 'div', 'mtj-todo-detail', todo.note));

    const ops = el(doc, 'div', 'mtj-todo-ops');
    if (isRepeatTrace && todo.history?.length) {
      const undoBtn = iconBtn(doc, 'restore', dict['ui.todo.repeat.undoBtn'], 'subtle', 14);
      undoBtn.addEventListener('click', async () => {
        undoBtn.disabled = true;
        try {
          await adapter.mutate('todo_toggle', { id: todo.id, done: false });
          if (adapter.signal.aborted) return;
          await refreshAll();
          adapter.toast(dict['ui.todo.repeat.rolledBackToast']);
        } catch (e) {
          adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
          undoBtn.disabled = false;
        }
      }, { signal });
      ops.append(undoBtn);
    }
    const editBtn = iconBtn(doc, 'edit', dict['ui.btn.edit'], 'subtle', 14);
    editBtn.addEventListener('click', () => openTodoModal(root, adapter, snap, () => refreshAll(), { todo }), { signal });
    const delBtn = iconBtn(doc, 'trash', dict['ui.btn.delete'], 'subtle danger', 14);
    delBtn.addEventListener('click', async () => {
      if (!await adapter.confirm(fmtUi(dict['ui.todo.deleteTitle'], { title: todo.title }), dict['ui.todo.deleteBody'], true)) return;
      delBtn.disabled = true;
      try {
        await adapter.mutate('todo_delete', { id: todo.id });
        if (adapter.signal.aborted) return;
        await refreshAll();
      } catch (e) {
        adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
        delBtn.disabled = false;
      }
    }, { signal });
    ops.append(editBtn, delBtn);

    row.append(leadControl, body, ops);
    return row;
  }

  function renderFileTodoRow(
    snap: JournalSnapshot,
    entry: FileTodoEntry,
    momentTitleMap: Map<string, string>,
    courseMap: ReturnType<typeof courseTitleMapUi>,
    dict: Record<string, string>,
    signal: AbortSignal,
  ): HTMLElement {
    const isTrace = entry.status === 'removed_from_file';
    const row = el(doc, 'div', `mtj-todo-row${entry.done ? ' done' : ''}${isTrace ? ' trace' : ''}`);
    const check = renderCheckbox(entry.done, entry.priority === 'high', isTrace, dict, signal, async () => {
      const res = await adapter.mutate('todo_toggle', { id: entry.id, done: !entry.done }) as {
        fileWritten?: boolean;
        fileNote?: string;
        fileNoteCode?: 'unconfigured' | 'not_found';
      };
      await refreshAll();
      notifyFileTodoToggle(res, !entry.done, dict);
    });

    const body = el(doc, 'div', 'mtj-todo-body');
    body.append(el(doc, 'div', 'mtj-todo-title', entry.title));
    const meta = el(doc, 'div', 'mtj-todo-meta');
    if (entry.priority === 'high') meta.append(el(doc, 'span', 'mtj-pill rose', dict['ui.todo.priority.high']));
    if (entry.dueDate) meta.append(el(doc, 'span', 'mtj-meta-txt', fmtUi(dict['ui.todo.datePrefix'], { date: entry.dueDate })));
    if (entry.linkedMomentId && momentTitleMap.has(entry.linkedMomentId)) {
      meta.append(el(doc, 'span', 'mtj-pill plum', fmtUi(dict['ui.todo.cardPrefix'], { title: momentTitleMap.get(entry.linkedMomentId)! })));
    }
    if (entry.linkedCourseId && courseMap.has(entry.linkedCourseId)) {
      const c = courseMap.get(entry.linkedCourseId)!;
      const cp = el(doc, 'span', 'mtj-un-pill', fmtUi(dict['ui.todo.coursePrefix'], { title: c.title }));
      cp.dataset.tone = c.color;
      meta.append(cp);
    }
    if (entry.done && entry.doneAt) meta.append(el(doc, 'span', 'mtj-meta-txt', fmtUi(dict['ui.todo.doneAt'], { date: entry.doneAt.slice(0, 10) })));
    if (isTrace) {
      meta.append(el(
        doc,
        'span',
        'mtj-pill amber',
        entry.removedAt
          ? fmtUi(dict['ui.todo.removedTraceAt'], { date: entry.removedAt.slice(0, 10) })
          : dict['ui.todo.removedTrace'],
      ));
    } else if (entry.done && !entry.fileChecked) {
      meta.append(el(doc, 'span', 'mtj-meta-txt', dict['ui.todo.markedDoneInJournal']));
    }
    if (meta.childElementCount) body.append(meta);

    if (entry.detail) {
      const expanded = expandedFileIds.has(entry.id);
      if (expanded || entry.detail.length <= 72) {
        body.append(el(doc, 'div', 'mtj-todo-detail', entry.detail));
      }
      if (entry.detail.length > 72) {
        const moreBtn = el(doc, 'button', 'mtj-link-btn', expanded ? dict['ui.todo.collapse'] : dict['ui.todo.expand']);
        moreBtn.type = 'button';
        moreBtn.addEventListener('click', () => {
          if (expanded) expandedFileIds.delete(entry.id);
          else expandedFileIds.add(entry.id);
          render();
        }, { signal });
        body.append(moreBtn);
      }
    }

    const ops = el(doc, 'div', 'mtj-todo-ops');
    if (!isTrace) {
      const editBtn = iconBtn(doc, 'fileLink', dict['ui.todo.linkTagBtn'], 'subtle', 14);
      editBtn.addEventListener('click', () => openTodoModal(root, adapter, snap, () => refreshAll(), { fileTodo: entry }), { signal });
      ops.append(editBtn);
    }

    row.append(check, body, ops);
    return row;
  }

  function renderTodosView(snap: JournalSnapshot, dict: Record<string, string>, signal: AbortSignal): HTMLElement {
    const wrap = el(doc, 'div', 'mtj-side-stack');
    const momentTitleMap = new Map(snap.moments.map((m) => [m.id, m.title]));
    const courseMap = courseTitleMapUi(snap.timetable.courses);

    // Quick-add bar (supports linking to Moment or Course!)
    const quick = el(doc, 'form', 'mtj-quick-add');
    const titleInput = el(doc, 'input', 'mtj-input mtj-quick-title');
    titleInput.type = 'text';
    titleInput.placeholder = dict['ui.todo.quickPlaceholder'];
    titleInput.maxLength = 240;

    const prioSelect = el(doc, 'select', 'mtj-select');
    for (const k of ['normal', 'high', 'low'] as const) {
      const o = el(doc, 'option', '', dict[`ui.todo.priority.${k}`]);
      o.value = k;
      prioSelect.append(o);
    }

    const dueInput = el(doc, 'input', 'mtj-input');
    dueInput.type = 'date';
    dueInput.title = dict['ui.todo.dueTitle'];

    const linkSelect = el(doc, 'select', 'mtj-select');
    const noneOpt = el(doc, 'option', '', dict['ui.todo.standalone']);
    noneOpt.value = '';
    linkSelect.append(noneOpt);
    const activeCourses = snap.timetable.courses.filter((c) => !c.archived);
    if (activeCourses.length) {
      const grp = doc.createElement('optgroup');
      grp.label = dict['ui.todo.groupCourse'];
      for (const c of activeCourses) {
        const o = el(doc, 'option', '', fmtUi(dict['ui.todo.optCourse'], { title: c.title }));
        o.value = 'course:' + c.id;
        grp.append(o);
      }
      linkSelect.append(grp);
    }
    const activeMoments = snap.moments.filter((c) => !c.archived);
    if (activeMoments.length) {
      const grp = doc.createElement('optgroup');
      grp.label = dict['ui.todo.groupMoment'];
      for (const m of activeMoments) {
        const o = el(doc, 'option', '', fmtUi(dict['ui.todo.optMoment'], { title: m.title }));
        o.value = 'moment:' + m.id;
        grp.append(o);
      }
      linkSelect.append(grp);
    }

    const addBtn = el(doc, 'button', 'mtj-btn primary mtj-quick-submit', dict['ui.todo.quickAddBtn']);
    addBtn.type = 'submit';
    quick.append(titleInput, prioSelect, dueInput, linkSelect, addBtn);

    quick.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const title = titleInput.value.trim();
      if (!title) return;
      addBtn.disabled = true;
      try {
        const sel = linkSelect.value;
        await adapter.mutate('todo_add', {
          title,
          priority: prioSelect.value,
          dueDate: dueInput.value || null,
          linkedMomentId: sel.startsWith('moment:') ? sel.slice(7) : null,
          linkedCourseId: sel.startsWith('course:') ? sel.slice(7) : null,
        });
        titleInput.value = '';
        await refreshAll();
        adapter.toast(dict['ui.todo.addedToast']);
      } catch (e) {
        adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
      } finally {
        addBtn.disabled = false;
      }
    }, { signal });
    wrap.append(quick);

    const activeFileTodos = snap.fileTodos.filter((f) => f.status === 'active');
    const traceFileTodos = snap.fileTodos.filter((f) => f.status === 'removed_from_file');
    const hasFileScope = Boolean(snap.todoFile.configured || activeFileTodos.length > 0 || traceFileTodos.length > 0);
    if (!hasFileScope && (todoFilter === 'file' || todoFilter === 'traces' || todoFilter === 'journal')) {
      todoFilter = 'open';
    }

    const filterRow = el(doc, 'div', 'mtj-todo-filter-bar');
    const filterBar = el(doc, 'div', 'mtj-filter-row');
    const tabs: Array<{ id: typeof todoFilter; label: string }> = hasFileScope
      ? [
        { id: 'open', label: dict['ui.todo.filterOpen'] },
        { id: 'journal', label: fmtUi(dict['ui.todo.filterJournal'], { count: snap.todos.length }) },
        { id: 'file', label: fmtUi(dict['ui.todo.filterFile'], { count: activeFileTodos.length }) },
        { id: 'done', label: dict['ui.todo.filterDone'] },
        ...(traceFileTodos.length > 0 ? [{ id: 'traces' as const, label: fmtUi(dict['ui.todo.filterTraces'], { count: traceFileTodos.length }) }] : []),
      ]
      : [
        { id: 'open', label: dict['ui.todo.filterOpen'] },
        { id: 'done', label: dict['ui.todo.filterDone'] },
      ];
    for (const tab of tabs) {
      const chip = el(doc, 'button', todoFilter === tab.id ? 'mtj-chip active' : 'mtj-chip', tab.label);
      chip.type = 'button';
      chip.addEventListener('click', () => { todoFilter = tab.id; adapter.setMemo('todoFilter', tab.id); render(); }, { signal });
      filterBar.append(chip);
    }
    filterRow.append(filterBar);

    if (!snap.todoFile.configured && adapter.admin) {
      const linkBtn = el(doc, 'button', 'mtj-link-btn mtj-inline-link');
      linkBtn.type = 'button';
      linkBtn.append(svgIcon(doc, 'clip', 13), el(doc, 'span', '', dict['ui.todo.linkFooter']));
      linkBtn.addEventListener('click', () => openSyncDrawer(root, adapter, () => snapshot!, (opts) => refreshAll(opts), startCoverFraming, 'connect'), { signal });
      filterRow.append(linkBtn);
    }
    wrap.append(filterRow);

    if (todoFilter === 'traces') {
      const group = el(doc, 'section', 'mtj-todo-group');
      const head = el(doc, 'div', 'mtj-todo-group-head');
      const titleStack = el(doc, 'div', 'mtj-head-stack');
      const hTitle = el(doc, 'h3', 'mtj-todo-group-title');
      hTitle.append(svgIcon(doc, 'trace', 15), el(doc, 'span', '', dict['ui.todo.tracesTitle']));
      titleStack.append(hTitle, el(doc, 'p', 'mtj-desc', dict['ui.todo.tracesDesc']));
      head.append(titleStack, el(doc, 'span', 'mtj-pill', dict['ui.todo.tracesPill']));
      group.append(head);
      if (!traceFileTodos.length) {
        const empty = el(doc, 'div', 'mtj-empty compact');
        empty.append(el(doc, 'p', '', dict['ui.todo.tracesEmpty']));
        group.append(empty);
      } else {
        const list = el(doc, 'div', 'mtj-todo-list');
        for (const entry of traceFileTodos) list.append(renderFileTodoRow(snap, entry, momentTitleMap, courseMap, dict, signal));
        group.append(list);
      }
      wrap.append(group);
      return wrap;
    }

    const showJournal = todoFilter === 'open' || todoFilter === 'journal' || todoFilter === 'done';
    const showFile = hasFileScope && (todoFilter === 'open' || todoFilter === 'file' || todoFilter === 'done');

    if (showJournal) {
      const items = snap.todos
        .filter((t) =>
          todoFilter === 'open'
            ? !t.done
            : todoFilter === 'done'
              ? (t.done || (Boolean(t.repeat) && (t.completedCount ?? 0) > 0))
              : true)
        .sort((a, b) =>
          todoFilter === 'done'
            ? (b.doneAt ?? b.updatedAt).localeCompare(a.doneAt ?? a.updatedAt)
            : 0);
      const group = el(doc, 'section', 'mtj-todo-group');
      const head = el(doc, 'div', 'mtj-todo-group-head');
      const hTitle = el(doc, 'h3', 'mtj-todo-group-title');
      hTitle.append(svgIcon(doc, 'todo', 15), el(doc, 'span', '', dict['ui.todo.journalTitle']));
      head.append(hTitle, el(doc, 'span', 'mtj-meta-txt', fmtUi(dict['ui.todo.countPill'], { count: items.length })));
      group.append(head);

      if (!items.length) {
        const empty = el(doc, 'div', 'mtj-empty compact');
        empty.append(el(doc, 'p', '', todoFilter === 'done' ? dict['ui.todo.journalEmptyDone'] : dict['ui.todo.journalEmptyOpen']));
        group.append(empty);
      } else {
        const list = el(doc, 'div', 'mtj-todo-list');
        const doneMode = todoFilter === 'done';
        for (const todo of items) list.append(renderJournalTodoRow(snap, todo, momentTitleMap, courseMap, dict, signal, doneMode));
        group.append(list);
      }
      wrap.append(group);
    }

    if (showFile) {
      const items = activeFileTodos.filter((f) =>
        todoFilter === 'open' ? !f.done : todoFilter === 'done' ? f.done : true);
      const group = el(doc, 'section', 'mtj-todo-group');
      const head = el(doc, 'div', 'mtj-todo-group-head');
      const hTitle = el(doc, 'h3', 'mtj-todo-group-title');
      hTitle.append(svgIcon(doc, 'clip', 15), el(doc, 'span', '', dict['ui.todo.fileTitle']));
      const modePill = snap.todoFile.configured
        ? el(doc, 'span', snap.todoFile.writeBack ? 'mtj-pill gold' : 'mtj-pill sage',
          snap.todoFile.writeBack ? dict['ui.todo.modeWriteBack'] : dict['ui.todo.modeReadOnly'])
        : el(doc, 'span', 'mtj-pill', dict['ui.todo.modeUnlinked']);
      head.append(hTitle, modePill);
      group.append(head);

      if (!items.length) {
        const empty = el(doc, 'div', 'mtj-empty compact');
        empty.append(el(doc, 'p', '', todoFilter === 'done' ? dict['ui.todo.fileEmptyDone'] : dict['ui.todo.fileEmptyOpen']));
        group.append(empty);
      } else {
        const bySection = new Map<string, FileTodoEntry[]>();
        for (const entry of items) {
          const key = entry.section || dict['ui.todo.ungrouped'];
          const arr = bySection.get(key) ?? [];
          arr.push(entry);
          bySection.set(key, arr);
        }
        for (const [sec, entries] of bySection) {
          group.append(el(doc, 'div', 'mtj-file-section-label', sec));
          const list = el(doc, 'div', 'mtj-todo-list');
          for (const entry of entries) list.append(renderFileTodoRow(snap, entry, momentTitleMap, courseMap, dict, signal));
          group.append(list);
        }
      }
      wrap.append(group);
    }

    return wrap;
  }

  function renderMobileBottomBar(snap: JournalSnapshot, dict: Record<string, string>, signal: AbortSignal): HTMLElement {
    const bar = el(doc, 'nav', 'mtj-bottom-bar');
    bar.setAttribute('aria-label', dict['ui.nav.mobileAria']);

    const calBtn = el(doc, 'button', activeTab === 'calendar' ? 'mtj-bottom-btn active' : 'mtj-bottom-btn');
    calBtn.type = 'button';
    calBtn.append(svgIcon(doc, 'calendar', 20), el(doc, 'span', '', dict['ui.tab.calendarShort']));
    calBtn.addEventListener('click', () => switchTab('calendar'), { signal });

    const ttBtn = el(doc, 'button', activeTab === 'timetable' ? 'mtj-bottom-btn active' : 'mtj-bottom-btn');
    ttBtn.type = 'button';
    ttBtn.append(svgIcon(doc, 'timetable', 20), el(doc, 'span', '', dict['ui.tab.timetableShort']));
    ttBtn.addEventListener('click', () => switchTab('timetable'), { signal });

    const fab = el(doc, 'button', 'mtj-fab');
    fab.type = 'button';
    fab.setAttribute('aria-label', dict['ui.nav.quickAddAria']);
    fab.append(svgIcon(doc, 'plus', 22));
    fab.addEventListener('click', () => {
      if (activeTab === 'todos') openTodoModal(root, adapter, snap, () => refreshAll());
      else if (activeTab === 'timetable') openCourseModal(root, adapter, snap, () => refreshAll());
      else openMomentModal(root, adapter, snap, () => refreshAll(), { defaultDate: selectedDate || snap.today });
    }, { signal });

    const todoBtn = el(doc, 'button', activeTab === 'todos' ? 'mtj-bottom-btn active' : 'mtj-bottom-btn');
    todoBtn.type = 'button';
    todoBtn.append(svgIcon(doc, 'todo', 20), el(doc, 'span', '', dict['ui.tab.todosShort']));
    todoBtn.addEventListener('click', () => switchTab('todos'), { signal });

    const syncBtn = el(doc, 'button', 'mtj-bottom-btn');
    syncBtn.type = 'button';
    syncBtn.append(
      svgIcon(doc, 'sync', 20),
      el(doc, 'span', '', snap.conflicts.length ? fmtUi(dict['ui.nav.conflictsShort'], { count: snap.conflicts.length }) : dict['ui.tab.syncShort']),
    );
    syncBtn.addEventListener('click', () => openSyncDrawer(root, adapter, () => snapshot!, (opts) => refreshAll(opts), startCoverFraming), { signal });

    bar.append(calBtn, ttBtn, fab, todoBtn, syncBtn);
    return bar;
  }

  function render() {
    renderController.abort();
    renderController = new AbortController();
    lifeStripUpdaters = [];
    const signal = renderController.signal;

    const dict = pickBrowserLocale(adapter.language, snapshot?.localeOverlay);
    if (loading && !snapshot) {
      const box = el(doc, 'div', 'mtj-paper-sheet mtj-empty');
      box.append(svgIcon(doc, 'sparkle', 26), el(doc, 'p', '', dict['ui.loading']));
      shell.replaceChildren(box);
      return;
    }
    if (!snapshot) {
      const box = el(doc, 'div', 'mtj-paper-sheet mtj-empty');
      box.append(svgIcon(doc, 'alert', 26), el(doc, 'p', '', loadError || dict['ui.offline']));
      const retry = el(doc, 'button', 'mtj-btn primary sm', dict['ui.btn.retry']);
      retry.type = 'button';
      retry.addEventListener('click', () => void refreshAll({ reloadCalendar: true }), { signal });
      box.append(retry);
      shell.replaceChildren(box);
      return;
    }

    const snap = snapshot;
    const frag = doc.createDocumentFragment();
    frag.append(renderMasthead(snap, dict, signal));
    const coverStrip = renderCoverStrip(snap, dict, signal);
    if (coverStrip) frag.append(coverStrip);

    if (snap.conflicts.length > 0) {
      const banner = el(doc, 'div', 'mtj-conflict-banner');
      const msg = el(doc, 'div');
      msg.append(
        el(doc, 'strong', '', fmtUi(dict['ui.conflict.bannerTitle'], { count: snap.conflicts.length })),
        el(doc, 'span', '', dict['ui.conflict.bannerSub']),
      );
      const resolveBtn = el(doc, 'button', 'mtj-btn sm primary', dict['ui.conflict.bannerBtn']);
      resolveBtn.type = 'button';
      resolveBtn.addEventListener('click', () => openSyncDrawer(root, adapter, () => snapshot!, (opts) => refreshAll(opts), startCoverFraming, 'sync'), { signal });
      banner.append(msg, resolveBtn);
      frag.append(banner);
    }

    const stage = el(doc, 'div', tabAnimate ? 'mtj-page-stage mtj-page-enter' : 'mtj-page-stage');
    tabAnimate = false;

    if (activeTab === 'calendar') {
      const hero = renderHeroStrip(snap, dict, signal);
      if (hero) stage.append(hero);
      const spread = el(doc, 'div', 'mtj-spread');
      if (calendar) {
        spread.append(renderCalendarBoard(snap, calendar, dict, signal));
        const rightCol = el(doc, 'div', 'mtj-side-stack');
        rightCol.append(renderSelectedDayPanel(snap, calendar, dict, signal), renderMomentsStream(snap, dict, signal));
        spread.append(rightCol);
      } else {
        spread.append(renderMomentsStream(snap, dict, signal));
      }
      stage.append(spread);
    } else if (activeTab === 'timetable') {
      stage.append(renderTimetableView(
        doc,
        root,
        snap,
        calendar,
        adapter,
        dict,
        timetableViewState,
        signal,
        () => refreshAll(),
        render,
      ));
    } else {
      stage.append(renderTodosView(snap, dict, signal));
    }
    frag.append(stage);

    if (adapter.mode === 'mobile') {
      frag.append(renderMobileBottomBar(snap, dict, signal));
    }
    shell.replaceChildren(frag);
  }

  render();
  void refreshAll({ reloadCalendar: true });
  adapter.scheduleRefresh(() => {
    if (!doc.hidden && !coverFraming && !root.querySelector('.mtj-backdrop')) {
      void refreshAll();
    }
  }, 20_000);
}
