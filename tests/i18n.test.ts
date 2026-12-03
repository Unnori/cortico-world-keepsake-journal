import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dayCalendarMeta } from '../src/calendar-meta.ts';
import { KEEPSAKE_JOURNAL } from '../src/definition.ts';
import { calendarEvents, icsLabelsFromDict, renderCalendar, timetableCalendarEvents } from '../src/ics.ts';
import { buildLocaleTemplate, validateLocaleParity } from '../src/locales/i18n-kit.ts';
import { emptyState } from '../src/model.ts';
import { saveMoment } from '../src/store.ts';
import { createKeepsakeI18n, EN_LOCALE, WORLD_ID, ZH_LOCALE } from '../src/strings.ts';
import { bulkUpsertTimetable } from '../src/timetable.ts';
import { formatBirthdayDisplayTitle, formatLifeElapsedValue } from '../src/ui/birthday-calc.ts';
import {
  formatDateLocale, formatHolidayMastheadPill, formatMonthTitleLocale, formatTimingDisplay,
  localizeCalendarBadge, localizeFestival, localizeHolidayName, localizeLunarText,
  localizeProfileName, localizeSolarTerm,
} from '../src/ui/calendar-locale.ts';
import { resolveDayMarks } from '../src/ui/calendar-marks.ts';
import { pickBrowserLocale } from '../src/ui/i18n.ts';
import { formatWeeksUi, isoWeekdayZhUi } from '../src/ui/timetable-calc.ts';
import { KeepsakeJournalWorld } from '../src/world.ts';
import { FakeHost } from './helpers/fake-host.ts';

const CJK_RE = /[\u4e00-\u9fff]/;

describe('Unnori two-layer i18n, full English operator UI, and external override guardrails', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kj-i18n-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps zh.json and en.json 100% aligned on keys, non-empty values, and {var} placeholders with zero CJK in en.json', () => {
    const check = validateLocaleParity(ZH_LOCALE, EN_LOCALE);
    expect(check).toEqual({ ok: true, missingInEn: [], extraInEn: [], placeholderMismatches: [] });

    const cjkLeaks = Object.entries(EN_LOCALE).filter(([, v]) => CJK_RE.test(v)).map(([k]) => k);
    expect(cjkLeaks).toEqual([]);

    const emptyZh = Object.entries(ZH_LOCALE).filter(([, v]) => v.trim().length === 0).map(([k]) => k);
    const emptyEn = Object.entries(EN_LOCALE).filter(([, v]) => v.trim().length === 0).map(([k]) => k);
    expect(emptyZh).toEqual([]);
    expect(emptyEn).toEqual([]);
  });

  it('keeps WebUI view, modal, timetable, and client adapters free of hardcoded CJK strings', () => {
    const uiFiles = [
      '../src/ui/app.ts',
      '../src/ui/modals.ts',
      '../src/ui/timetable.ts',
      '../src/webui/client.ts',
      '../src/mobile/client.ts',
    ];
    for (const rel of uiFiles) {
      const raw = readFileSync(new URL(rel, import.meta.url), 'utf8');
      const stripped = raw
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
      expect(stripped, `${rel} should not contain hardcoded CJK text`).not.toMatch(CJK_RE);
    }
  });

  it('renders clean English calendar metadata, marks, birthday elapsed values, and timetable helpers', () => {
    const enDict = pickBrowserLocale('en');
    expect(formatDateLocale('2026-12-03', 'en', enDict)).toBe('Thu, Dec 3, 2026');
    expect(formatMonthTitleLocale(2026, 12, 'en')).toBe('December 2026');
    expect(localizeSolarTerm('大雪', 'en', false)).toBe('Major Snow');
    expect(localizeSolarTerm('大雪', 'en', true)).toBe('Daxue');
    expect(localizeFestival('圣诞节', 'en', false)).toBe('Christmas');
    expect(localizeFestival('春节', 'en', false)).toBe('Lunar New Year');
    expect(localizeHolidayName('国庆节、中秋节', 'en')).toBe('National & Mid-Autumn');
    expect(formatHolidayMastheadPill({ name: '国庆节', kind: 'off' }, 'en', enDict)).toBe('National Day · Off');
    expect(formatHolidayMastheadPill({ name: '国庆节', kind: 'work' }, 'en', enDict)).toBe('National Day · Work');

    const lunar = localizeLunarText('十月廿五', '廿五', 'en');
    expect(lunar.full).toBe('Lunar 10/25');
    expect(lunar.day).toBe('L·25');

    const christmasMeta = dayCalendarMeta('2026-12-25');
    expect(localizeCalendarBadge(christmasMeta, 'en')).toBe('Christmas');
    expect(localizeCalendarBadge(christmasMeta, 'en')).not.toMatch(CJK_RE);

    const marks = resolveDayMarks({
      moments: [{ card: { kind: 'recurring', title: 'Alex', icon: 'cake' } }],
      classes: [{ title: 'Calculus' }, { title: 'Physics' }],
      todos: [{ title: 'Lab report' }],
      fileTodos: [],
    }, enDict);
    for (const m of marks) {
      expect(m.label).not.toMatch(CJK_RE);
      expect(m.shortLabel).not.toMatch(CJK_RE);
      expect(m.tooltip).not.toMatch(CJK_RE);
    }

    expect(formatBirthdayDisplayTitle({ title: 'Alex', isBirthday: true, birthYear: 2000, frequency: 'yearly' }, 2026, enDict))
      .toBe("Alex's Birthday (Age 26)");
    expect(formatLifeElapsedValue({ day: 100.5, week: 14.36, month: 3.3, year: 0.28 }, 'day', enDict))
      .toBe('100.50 days');
    expect(formatWeeksUi([1, 3, 5, 7], enDict)).toBe('Wks 1-7 (odd)');
    expect(isoWeekdayZhUi(1, enDict)).toBe('Mon');
    expect(localizeProfileName({ id: 'summer', name: '夏令时作息' }, enDict)).toBe('Summer schedule');
    expect(localizeProfileName({ id: 'summer', name: 'My Custom Bell' }, enDict)).toBe('My Custom Bell');

    expect(formatTimingDisplay({
      kind: 'event',
      startTime: undefined,
      timing: { date: '2026-12-06', remaining: 3, label: '3 天后', milestones: [] },
    }, enDict)).toBe('In 3d');
  });

  it('localizes server webUi badges, panel errors/warnings, sync_now local message, and English .ics exports', async () => {
    const ctx = fakeWorldContext(KEEPSAKE_JOURNAL, { scratchDir: dir });
    ctx.cfg.port = 0;
    ctx.cfg.holidays.enabled = false;
    const world = new KeepsakeJournalWorld(ctx);
    await world.start(new FakeHost());

    const enUi = world.webUi('en');
    expect(enUi.label).toBe('Keepsake Journal');
    const syncBadge = enUi.badges?.find((b) => b.label === 'Sync');
    expect(syncBadge?.value).toBe('Local');

    const invokeEn = enUi.invoke!;
    const syncRes = await invokeEn('journal', 'sync_now', []) as { message: string };
    expect(syncRes.message).toBe('Currently running in local mode.');
    expect(syncRes.message).not.toMatch(CJK_RE);

    await expect(invokeEn('journal', 'save_password', [''])).rejects.toThrow(/CalDAV app-specific password/);
    await expect(invokeEn('journal', 'cover_image', [])).rejects.toThrow(/No custom cover image/);

    const fontRes = await invokeEn('journal', 'font_apply', [{ enabled: true, source: 'local', localPath: '' }]) as { warning: string };
    expect(fontRes.warning).toContain('No local font file found');
    expect(fontRes.warning).not.toMatch(CJK_RE);

    // English .ics export
    const state = emptyState();
    const now = new Date('2026-09-01T00:00:00Z');
    const lunarCard = saveMoment({
      kind: 'recurring',
      frequency: 'lunar-yearly',
      title: 'Mid-Autumn Dinner',
      date: '2026-09-25',
      lunar: { year: 2026, month: 8, day: 15, leap: false },
    }, now);
    state.moments[lunarCard.id] = lunarCard;
    bulkUpsertTimetable(state, {
      term: { name: 'Fall 2026', startDate: '2026-09-07', totalWeeks: 2 },
      courses: [{
        title: 'Linear Algebra',
        teacher: 'Prof. Lin',
        sessions: [{ dayOfWeek: 1, weeks: [1], startSlot: 1, endSlot: 2, location: 'Room 101' }],
      }],
    }, now);

    const enLabels = icsLabelsFromDict(EN_LOCALE);
    const fullIcs = renderCalendar(calendarEvents(state, '2026-09-01', false, { includeTimetable: true, labels: enLabels }), 'UTC', enLabels.calName);
    expect(fullIcs).toContain('X-WR-CALNAME:Keepsake Journal');
    expect(fullIcs).toContain('Mid-Autumn Dinner (Lunar)');
    expect(fullIcs).toContain('Instructor: Prof. Lin');
    expect(fullIcs).toContain('Slots: Periods 1-2');

    const ttIcs = renderCalendar(timetableCalendarEvents(state, enLabels), 'UTC', enLabels.timetableCalName);
    expect(ttIcs).toContain('X-WR-CALNAME:Keepsake Journal - Timetable');
    expect(ttIcs).not.toMatch(CJK_RE);

    await world.stop();
  });

  it('loads external persistent user locale overrides with all 5 safety guardrails', async () => {
    const localesDir = join(dir, WORLD_ID, 'locales');
    await mkdir(localesDir, { recursive: true });
    const warnings: string[] = [];
    const i18n = createKeepsakeI18n(dir, (m) => warnings.push(m));

    await writeFile(join(localesDir, 'ja.json'), JSON.stringify({
      _meta: { schemaVersion: 1 },
      'world.label': 'メモリーズ手帳',
      'ui.tab.timetable': '時間割',
      'ui.btn.today': '',
      'badge.conflict': '{wrongVar} 件の競合',
      'legacy.removed.key': 'ignored',
    }), 'utf8');

    const ja = i18n.resolve('ja');
    expect(ja['world.label']).toBe('メモリーズ手帳');
    expect(ja['ui.tab.timetable']).toBe('時間割');
    expect(ja['ui.btn.today']).toBe(EN_LOCALE['ui.btn.today']);
    expect(ja['badge.conflict']).toBe(EN_LOCALE['badge.conflict']);
    expect(Object.prototype.hasOwnProperty.call(ja, 'legacy.removed.key')).toBe(false);
    expect(warnings.some((w) => w.includes('placeholder mismatch'))).toBe(true);

    const overlay = i18n.clientOverlay('ja', 'ui.');
    expect(overlay).toEqual({ 'ui.tab.timetable': '時間割' });

    await writeFile(join(localesDir, 'ko.json'), '{ broken json', 'utf8');
    const ko = i18n.resolve('ko');
    expect(ko['world.label']).toBe(EN_LOCALE['world.label']);

    const tpl = buildLocaleTemplate(WORLD_ID, ZH_LOCALE, 'ja');
    expect(tpl._meta.language).toBe('ja');
    expect(tpl['world.label']).toBe('');
  });

  it('never deletes persistent user locales directory when clearing World storage parts', async () => {
    const ctx = fakeWorldContext(KEEPSAKE_JOURNAL, { scratchDir: dir });
    ctx.cfg.port = 0;
    ctx.cfg.holidays.enabled = false;
    const world = new KeepsakeJournalWorld(ctx);
    await world.start(new FakeHost());

    const localesDir = join(ctx.dataDir, WORLD_ID, 'locales');
    await mkdir(localesDir, { recursive: true });
    const jaFile = join(localesDir, 'ja.json');
    await writeFile(jaFile, JSON.stringify({ 'world.label': 'メモリーズ手帳' }), 'utf8');

    for (const part of world.webUi('zh').storage ?? []) {
      await part.clear();
    }
    expect(existsSync(jaFile)).toBe(true);
    await world.stop();
  });
});
