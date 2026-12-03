import { join } from 'node:path';
import { KJ_EVENTS } from './events.ts';
import enLocale from './locales/en.json' with { type: 'json' };
import { createI18n, formatMessage } from './locales/i18n-kit.ts';
import zhLocale from './locales/zh.json' with { type: 'json' };

export const WORLD_ID = 'keepsake-journal';

export const WORLD_LABEL = {
  zh: zhLocale['world.label'],
  en: enLocale['world.label'],
} as const;

export const EVENTS = KJ_EVENTS;

export { formatMessage };
export const ZH_LOCALE = zhLocale;
export const EN_LOCALE = enLocale;

export function createKeepsakeI18n(dataDir?: string, onWarn?: (message: string) => void) {
  return createI18n({
    extensionId: WORLD_ID,
    zh: zhLocale,
    en: enLocale,
    overrideDir: dataDir ? () => join(dataDir, WORLD_ID, 'locales') : undefined,
    onWarn,
  });
}
