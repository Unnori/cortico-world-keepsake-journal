import { Solar } from 'lunar-javascript';
import { dateParts, weekdayZh } from './date-calc.ts';
import type { CalendarDayMeta, CivilDate, HolidayDay } from './model.ts';

const ROMANTIC_AND_POPULAR: Readonly<Record<string, string>> = {
  '03-14': '白色情人节',
  '05-20': '520',
  '10-31': '万圣夜',
  '11-01': '万圣节',
  '11-11': '光棍节',
  '12-24': '平安夜',
};

const SHORT_FESTIVAL: Readonly<Record<string, string>> = {
  元旦节: '元旦',
  劳动节: '劳动节',
  国际劳动妇女节: '妇女节',
  妇女节: '妇女节',
  国际儿童节: '儿童节',
  儿童节: '儿童节',
  植树节: '植树节',
  青年节: '青年节',
  建党节: '建党节',
  建军节: '建军节',
  教师节: '教师节',
  国庆节: '国庆',
  春节: '春节',
  元宵节: '元宵',
  龙头节: '龙抬头',
  端午节: '端午',
  七夕节: '七夕',
  中秋节: '中秋',
  重阳节: '重阳',
  腊八节: '腊八',
  除夕: '除夕',
  清明节: '清明',
  情人节: '情人节',
  母亲节: '母亲节',
  父亲节: '父亲节',
  圣诞节: '圣诞节',
  感恩节: '感恩节',
  愚人节: '愚人节',
  万圣节前夜: '万圣夜',
};

const CURATED_OTHER_FESTIVALS = new Set([
  '寒衣节', '下元节', '中元节', '花朝节', '小年', '北方小年', '南方小年', '二月二', '龙抬头', '龙头节',
  '万圣节', '万圣夜', '感恩节', '复活节', '光棍节', '记者节', '护士节', '地球日', '世界读书日', '世界地球日',
]);

function shortLabel(name: string): string {
  return SHORT_FESTIVAL[name] ?? (name.length > 5 ? name.slice(0, 5) : name);
}

function dedupe(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const item = raw.trim();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

export function formatWorkdayBadge(holidayName: string): string {
  return /调休|补班/.test(holidayName) ? `${holidayName} · 班` : `${holidayName}调休 · 班`;
}

export function dayCalendarMeta(date: CivilDate, holiday?: HolidayDay): CalendarDayMeta {
  const [year, month, day] = dateParts(date);
  const solar = Solar.fromYmd(year, month, day);
  const lunar = solar.getLunar();
  const lunarMonth = lunar.getMonthInChinese();
  const lunarDayRaw = lunar.getDayInChinese();
  const lunarDay = lunarDayRaw === '初一' ? lunarMonth + '月' : lunarDayRaw;
  const lunarFull = lunarMonth + '月' + lunarDayRaw;
  const jieQi = lunar.getJieQi() || undefined;

  const extra = ROMANTIC_AND_POPULAR[date.slice(5)];
  const primaryFestivals = dedupe([
    ...lunar.getFestivals(),
    ...solar.getFestivals(),
    ...(extra ? [extra] : []),
  ]);
  const curatedOthers = dedupe([
    ...lunar.getOtherFestivals(),
    ...solar.getOtherFestivals(),
  ]).filter((name) => CURATED_OTHER_FESTIVALS.has(name) && !primaryFestivals.includes(name));
  const festivals = [...primaryFestivals, ...curatedOthers];

  const holidayInfo = holiday ? { name: holiday.name, kind: holiday.isOffDay ? 'off' as const : 'work' as const } : undefined;

  let badge = lunarDay;
  let badgeTone: CalendarDayMeta['badgeTone'] = 'lunar';
  if (primaryFestivals.length) {
    badge = shortLabel(primaryFestivals[0]);
    badgeTone = holidayInfo?.kind === 'off' ? 'holiday' : 'festival';
  } else if (jieQi) {
    badge = jieQi;
    badgeTone = jieQi === '清明' && holidayInfo?.kind === 'off' ? 'holiday' : 'solar-term';
  } else if (holidayInfo?.kind === 'off') {
    badge = shortLabel(holidayInfo.name);
    badgeTone = 'holiday';
  } else if (curatedOthers.length) {
    badge = shortLabel(curatedOthers[0]);
    badgeTone = 'festival';
  }

  return {
    date,
    lunarDay,
    lunarFull,
    jieQi,
    festivals,
    holiday: holidayInfo,
    badge,
    badgeTone,
  };
}

export function formatTodaySummary(date: CivilDate, holiday?: HolidayDay): string {
  const meta = dayCalendarMeta(date, holiday);
  const extras: string[] = [];
  if (meta.jieQi) extras.push(meta.jieQi);
  if (meta.festivals.length) extras.push(meta.festivals[0]);
  if (meta.holiday) {
    extras.push(meta.holiday.kind === 'off' ? `${meta.holiday.name}·休` : formatWorkdayBadge(meta.holiday.name).replace(' · ', '·'));
  }
  const suffix = extras.length ? ' · ' + dedupe(extras).join(' · ') : '';
  return `${date} ${weekdayZh(date)}（农历${meta.lunarFull}${suffix}）`;
}
