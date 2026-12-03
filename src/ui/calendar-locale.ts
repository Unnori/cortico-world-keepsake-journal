/**
 * Browser-safe calendar, lunar date, solar term, festival, holiday, and timing localization helpers.
 * Keeps canonical Chinese data untouched for model-facing prompts/receipts while rendering clean,
 * idiomatic English (or user-overlaid locale strings) in non-Chinese UI sessions.
 */
import type { CalendarDayMeta, CivilDate, ScheduleProfile } from '../model.ts';
import { fmtUi, isZhLanguage } from './i18n.ts';
import type { MomentCardView } from './types.ts';

const EN_MONTHS_SHORT = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const EN_MONTHS_LONG = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

const LUNAR_MONTH_NUM: Readonly<Record<string, number>> = {
  正: 1, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 冬: 11, 十一: 11, 腊: 12, 十二: 12,
};

const LUNAR_DAY_NUM: Readonly<Record<string, number>> = {
  初一: 1, 初二: 2, 初三: 3, 初四: 4, 初五: 5, 初六: 6, 初七: 7, 初八: 8, 初九: 9, 初十: 10,
  十一: 11, 十二: 12, 十三: 13, 十四: 14, 十五: 15, 十六: 16, 十七: 17, 十八: 18, 十九: 19, 二十: 20,
  廿一: 21, 廿二: 22, 廿三: 23, 廿四: 24, 廿五: 25, 廿六: 26, 廿七: 27, 廿八: 28, 廿九: 29, 三十: 30,
};

const ZH_LUNAR_MONTHS = ['正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月'] as const;
const ZH_LUNAR_DAYS = [
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
] as const;

interface SolarTermInfo {
  slug: string;
  en: string;
  enShort: string;
}

const SOLAR_TERMS: Readonly<Record<string, SolarTermInfo>> = {
  立春: { slug: 'lichun', en: 'Start of Spring', enShort: 'Lichun' },
  雨水: { slug: 'yushui', en: 'Rain Water', enShort: 'Yushui' },
  惊蛰: { slug: 'jingzhe', en: 'Awakening of Insects', enShort: 'Jingzhe' },
  春分: { slug: 'chunfen', en: 'Spring Equinox', enShort: 'Equinox' },
  清明: { slug: 'qingming', en: 'Qingming', enShort: 'Qingming' },
  谷雨: { slug: 'guyu', en: 'Grain Rain', enShort: 'Guyu' },
  立夏: { slug: 'lixia', en: 'Start of Summer', enShort: 'Lixia' },
  小满: { slug: 'xiaoman', en: 'Grain Buds', enShort: 'Xiaoman' },
  芒种: { slug: 'mangzhong', en: 'Grain in Ear', enShort: 'Mangzhong' },
  夏至: { slug: 'xiazhi', en: 'Summer Solstice', enShort: 'Solstice' },
  小暑: { slug: 'xiaoshu', en: 'Minor Heat', enShort: 'Xiaoshu' },
  大暑: { slug: 'dashu', en: 'Major Heat', enShort: 'Dashu' },
  立秋: { slug: 'liqiu', en: 'Start of Autumn', enShort: 'Liqiu' },
  处暑: { slug: 'chushu', en: 'End of Heat', enShort: 'Chushu' },
  白露: { slug: 'bailu', en: 'White Dew', enShort: 'Bailu' },
  秋分: { slug: 'qiufen', en: 'Autumn Equinox', enShort: 'Equinox' },
  寒露: { slug: 'hanlu', en: 'Cold Dew', enShort: 'Hanlu' },
  霜降: { slug: 'shuangjiang', en: "Frost's Descent", enShort: 'Shuangjiang' },
  立冬: { slug: 'lidong', en: 'Start of Winter', enShort: 'Lidong' },
  小雪: { slug: 'xiaoxue', en: 'Minor Snow', enShort: 'Xiaoxue' },
  大雪: { slug: 'daxue', en: 'Major Snow', enShort: 'Daxue' },
  冬至: { slug: 'dongzhi', en: 'Winter Solstice', enShort: 'Solstice' },
  小寒: { slug: 'xiaohan', en: 'Minor Cold', enShort: 'Xiaohan' },
  大寒: { slug: 'dahan', en: 'Major Cold', enShort: 'Dahan' },
};

const FESTIVALS_EN: Readonly<Record<string, { full: string; short: string }>> = {
  元旦: { full: "New Year's Day", short: 'New Year' },
  元旦节: { full: "New Year's Day", short: 'New Year' },
  春节: { full: 'Lunar New Year', short: 'Spring Fest' },
  除夕: { full: "Lunar New Year's Eve", short: 'NYE (L)' },
  元宵: { full: 'Lantern Festival', short: 'Lantern' },
  元宵节: { full: 'Lantern Festival', short: 'Lantern' },
  龙抬头: { full: 'Dragon Head-Raising', short: 'Longtaitou' },
  龙头节: { full: 'Dragon Head-Raising', short: 'Longtaitou' },
  二月二: { full: 'Dragon Head-Raising', short: 'Longtaitou' },
  清明: { full: 'Qingming Festival', short: 'Qingming' },
  清明节: { full: 'Qingming Festival', short: 'Qingming' },
  端午: { full: 'Dragon Boat Festival', short: 'Dragon Boat' },
  端午节: { full: 'Dragon Boat Festival', short: 'Dragon Boat' },
  七夕: { full: 'Qixi Festival', short: 'Qixi' },
  七夕节: { full: 'Qixi Festival', short: 'Qixi' },
  中元节: { full: 'Ghost Festival', short: 'Zhongyuan' },
  中秋: { full: 'Mid-Autumn Festival', short: 'Mid-Autumn' },
  中秋节: { full: 'Mid-Autumn Festival', short: 'Mid-Autumn' },
  重阳: { full: 'Double Ninth Festival', short: 'Chongyang' },
  重阳节: { full: 'Double Ninth Festival', short: 'Chongyang' },
  寒衣节: { full: 'Winter Clothing Day', short: 'Hanyi' },
  下元节: { full: 'Xiayuan Festival', short: 'Xiayuan' },
  花朝节: { full: 'Flower Festival', short: 'Huazhao' },
  腊八: { full: 'Laba Festival', short: 'Laba' },
  腊八节: { full: 'Laba Festival', short: 'Laba' },
  小年: { full: 'Little New Year', short: 'Xiaonian' },
  北方小年: { full: 'Northern Little New Year', short: 'Xiaonian' },
  南方小年: { full: 'Southern Little New Year', short: 'Xiaonian' },
  情人节: { full: "Valentine's Day", short: 'Valentine' },
  白色情人节: { full: 'White Day', short: 'White Day' },
  妇女节: { full: "Women's Day", short: "Women's" },
  国际劳动妇女节: { full: "Women's Day", short: "Women's" },
  植树节: { full: 'Arbor Day', short: 'Arbor Day' },
  愚人节: { full: "April Fools' Day", short: 'April Fools' },
  复活节: { full: 'Easter', short: 'Easter' },
  世界地球日: { full: 'Earth Day', short: 'Earth Day' },
  地球日: { full: 'Earth Day', short: 'Earth Day' },
  世界读书日: { full: 'World Book Day', short: 'Book Day' },
  劳动节: { full: 'Labor Day', short: 'Labor Day' },
  青年节: { full: 'Youth Day', short: 'Youth Day' },
  护士节: { full: "Nurses' Day", short: "Nurses'" },
  母亲节: { full: "Mother's Day", short: "Mother's" },
  '520': { full: '520 Day', short: '520' },
  儿童节: { full: "Children's Day", short: "Children's" },
  国际儿童节: { full: "Children's Day", short: "Children's" },
  父亲节: { full: "Father's Day", short: "Father's" },
  建党节: { full: 'CPC Founding Day', short: 'Jul 1' },
  建军节: { full: 'Army Day', short: 'Army Day' },
  教师节: { full: "Teachers' Day", short: "Teachers'" },
  国庆: { full: 'National Day', short: 'National' },
  国庆节: { full: 'National Day', short: 'National' },
  万圣夜: { full: 'Halloween Eve', short: 'Halloween' },
  万圣节前夜: { full: 'Halloween Eve', short: 'Halloween' },
  万圣节: { full: 'Halloween', short: 'Halloween' },
  记者节: { full: "Journalists' Day", short: 'Press Day' },
  光棍节: { full: "Singles' Day", short: '11.11' },
  感恩节: { full: 'Thanksgiving', short: 'Thanksgiving' },
  平安夜: { full: 'Christmas Eve', short: 'Xmas Eve' },
  圣诞节: { full: 'Christmas', short: 'Christmas' },
  国际消费者权益日: { full: 'Consumer Rights Day', short: '3.15' },
  世界气象日: { full: 'World Meteorological Day', short: 'Weather Day' },
  世界水日: { full: 'World Water Day', short: 'Water Day' },
  世界卫生日: { full: 'World Health Day', short: 'Health Day' },
  世界无烟日: { full: 'No Tobacco Day', short: 'No Tobacco' },
  全国爱眼日: { full: 'Eye Care Day', short: 'Eye Day' },
  世界环境日: { full: 'Environment Day', short: 'Env Day' },
  国际奥林匹克日: { full: 'Olympic Day', short: 'Olympic' },
  国际禁毒日: { full: 'Anti-Drug Day', short: '6.26' },
  世界人口日: { full: 'World Population Day', short: 'Pop. Day' },
  世界粮食日: { full: 'World Food Day', short: 'Food Day' },
  联合国日: { full: 'UN Day', short: 'UN Day' },
  世界艾滋病日: { full: 'World AIDS Day', short: 'AIDS Day' },
  国家公祭日: { full: 'National Memorial Day', short: 'Memorial' },
};

export function isoWeekdayFromDate(date: CivilDate): number {
  const [y, m, d] = date.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

export function weekdayLabelLocale(isoDow: number, dict: Record<string, string>): string {
  return dict[`ui.weekday.iso.${isoDow}`] ?? `D${isoDow}`;
}

export function formatDateLocale(date: CivilDate, language: string, dict: Record<string, string>): string {
  const [y, m, d] = date.split('-').map(Number);
  const dow = weekdayLabelLocale(isoWeekdayFromDate(date), dict);
  if (isZhLanguage(language)) {
    return `${y}年${m}月${d}日 ${dow}`;
  }
  const monthName = EN_MONTHS_SHORT[m] ?? String(m);
  return `${dow}, ${monthName} ${d}, ${y}`;
}

export function formatMonthTitleLocale(year: number, month: number, language: string): string {
  if (isZhLanguage(language)) {
    return `${year}年${String(month).padStart(2, '0')}月`;
  }
  return `${EN_MONTHS_LONG[month] ?? String(month)} ${year}`;
}

export function solarTermSlug(jieQi: string | undefined): string | undefined {
  return jieQi ? SOLAR_TERMS[jieQi]?.slug : undefined;
}

export function localizeSolarTerm(jieQi: string, language: string, compact = false): string {
  if (isZhLanguage(language)) return jieQi;
  const info = SOLAR_TERMS[jieQi];
  if (!info) return jieQi;
  return compact ? info.enShort : info.en;
}

export function localizeFestival(name: string, language: string, compact = false): string {
  if (isZhLanguage(language)) return name;
  const exact = FESTIVALS_EN[name];
  if (exact) return compact ? exact.short : exact.full;
  return name;
}

export function localizeHolidayName(name: string, language: string): string {
  if (isZhLanguage(language)) return name;
  const cleaned = name.replace(/调休|补班/g, '').trim();
  const parts = cleaned.split(/[、,，/]+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    return parts.map((p) => localizeFestival(p, language, true)).join(' & ');
  }
  return localizeFestival(cleaned || name, language, false);
}

export function formatHolidayMastheadPill(
  holiday: { name: string; kind: 'off' | 'work' },
  language: string,
  dict: Record<string, string>,
): string {
  const localizedName = localizeHolidayName(holiday.name, language);
  if (holiday.kind === 'off') {
    return fmtUi(dict['ui.masthead.holidayOff'], { name: localizedName });
  }
  if (isZhLanguage(language) && /调休|补班/.test(holiday.name)) {
    return fmtUi(dict['ui.masthead.holidayWorkRaw'], { name: localizedName });
  }
  return fmtUi(dict['ui.masthead.holidayWork'], { name: localizedName });
}

export function localizeLunarText(
  lunarFull: string,
  lunarDay: string,
  language: string,
): { full: string; day: string } {
  if (isZhLanguage(language)) return { full: lunarFull, day: lunarDay };
  const m = /^(闰)?(正|十一|十二|[一二三四五六七八九十冬腊])月(.+)$/.exec(lunarFull.trim());
  if (!m) return { full: `Lunar ${lunarFull}`, day: lunarDay };
  const leap = Boolean(m[1]);
  const monthNum = LUNAR_MONTH_NUM[m[2]];
  const dayNum = LUNAR_DAY_NUM[m[3]];
  if (!monthNum || !dayNum) return { full: `Lunar ${lunarFull}`, day: lunarDay };
  const leapStr = leap ? 'Leap ' : '';
  const full = `Lunar ${leapStr}${monthNum}/${dayNum}`;
  const day = dayNum === 1 ? `L${leap ? '*' : ''}${monthNum}/1` : `L·${dayNum}`;
  return { full, day };
}

export function localizeCalendarBadge(meta: CalendarDayMeta, language: string): string {
  if (isZhLanguage(language)) return meta.badge;
  if (meta.badgeTone === 'solar-term') {
    return localizeSolarTerm(meta.jieQi ?? meta.badge, language, true);
  }
  if (meta.badgeTone === 'holiday') {
    const raw = meta.festivals[0] ?? meta.holiday?.name ?? meta.badge;
    const parts = raw.split(/[、,，/]+/).map((p) => p.trim()).filter(Boolean);
    return parts.length > 1
      ? parts.map((p) => localizeFestival(p, language, true)).join(' & ')
      : localizeFestival(raw, language, true);
  }
  if (meta.badgeTone === 'festival') {
    return localizeFestival(meta.festivals[0] ?? meta.badge, language, true);
  }
  return localizeLunarText(meta.lunarFull, meta.lunarDay, language).day;
}

export function formatTimingDisplay(
  card: Pick<MomentCardView, 'kind' | 'startTime' | 'timing'>,
  dict: Record<string, string>,
): string {
  const { remaining, label } = card.timing;
  if (card.kind === 'event') {
    if (remaining === 0) return card.startTime ?? dict['ui.timing.today'];
    if (remaining > 0) return fmtUi(dict['ui.timing.inDays'], { days: remaining });
    return fmtUi(dict['ui.timing.daysAgo'], { days: Math.abs(remaining) });
  }
  if (remaining === 0 && (label === '今天' || card.kind === 'countdown' || card.kind === 'recurring')) {
    return dict['ui.timing.today'];
  }
  return label;
}

export function localizeProfileName(profile: Pick<ScheduleProfile, 'id' | 'name'>, dict: Record<string, string>): string {
  if (profile.id === 'summer' && profile.name === '夏令时作息') return dict['ui.tt.profileSummer'];
  if (profile.id === 'winter' && profile.name === '冬令时作息') return dict['ui.tt.profileWinter'];
  return profile.name;
}

export function formatBirthdayPickerMonth(
  month: number,
  isLunar: boolean,
  language: string,
  dict: Record<string, string>,
): string {
  if (isZhLanguage(language)) {
    return isLunar ? (ZH_LUNAR_MONTHS[month - 1] ?? `${month}月`) : fmtUi(dict['ui.modal.moment.monthOpt'], { month });
  }
  return isLunar
    ? `Lunar M${month}`
    : (EN_MONTHS_SHORT[month] ?? fmtUi(dict['ui.modal.moment.monthOpt'], { month }));
}

export function formatBirthdayPickerDay(
  day: number,
  isLunar: boolean,
  language: string,
  dict: Record<string, string>,
): string {
  if (isZhLanguage(language)) {
    return isLunar ? (ZH_LUNAR_DAYS[day - 1] ?? `${day}日`) : fmtUi(dict['ui.modal.moment.dayOpt'], { day });
  }
  return isLunar ? `Day ${day}` : String(day);
}

export function localizeConflictLocalTitle(title: string, dict: Record<string, string>): string {
  return title === '(手账中已删除或归档)' ? dict['ui.conflict.localDeleted'] : title;
}
