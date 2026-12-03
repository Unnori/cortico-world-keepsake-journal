declare module 'lunar-javascript' {
  interface LunarMonth {
    getMonth(): number;
    getDayCount(): number;
  }
  interface SolarDate {
    toYmd(): string;
    getWeek(): number;
    getWeekInChinese(): string;
    getFestivals(): string[];
    getOtherFestivals(): string[];
    getLunar(): LunarDate;
  }
  interface LunarDate {
    getYear(): number;
    getMonth(): number;
    getDay(): number;
    getMonthInChinese(): string;
    getDayInChinese(): string;
    getJieQi(): string;
    getFestivals(): string[];
    getOtherFestivals(): string[];
    getSolar(): SolarDate;
  }
  export const Solar: { fromYmd(year: number, month: number, day: number): SolarDate };
  export const Lunar: { fromYmd(year: number, month: number, day: number): LunarDate };
  export const LunarYear: { fromYear(year: number): { getMonthsInYear(): LunarMonth[] } };
}
