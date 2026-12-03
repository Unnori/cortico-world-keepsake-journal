import type { ConfigGroup } from 'cortico/core/types.ts';
import { createKeepsakeI18n, WORLD_ID } from './strings.ts';

export const CALDAV_PASSWORD = 'CORTICO_KEEPSAKE_JOURNAL_CALDAV_PASSWORD';
export const DEFAULT_HOLIDAY_SOURCE = 'https://fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/{year}.json';
export const DEFAULT_FONT_CATALOG = 'https://fontsforletters.sqnori.com/catalog.json';

export type FontSource = 'r2' | 'local';
export type FontScope = 'display' | 'all';
export type CalDavDirection = 'push_only' | 'pull_only' | 'two_way';

export const FONT_SCALE_MIN = 0.85;
export const FONT_SCALE_MAX = 1.3;
export const COVER_ZOOM_MIN = 1;
export const COVER_ZOOM_MAX = 2.5;

export interface CoverPosition {
  x: number;
  y: number;
  zoom: number;
}

export function clampFontScale(value: unknown, fallback = 1): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, n));
  return Math.round(clamped * 100) / 100;
}

export function normalizeCoverPosition(raw: unknown, base: CoverPosition = { x: 50, y: 50, zoom: 1 }): CoverPosition {
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const clampNum = (v: unknown, min: number, max: number, fallback: number) => {
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.round(Math.min(max, Math.max(min, n)) * 100) / 100;
  };
  return {
    x: clampNum(rec.x, 0, 100, base.x),
    y: clampNum(rec.y, 0, 100, base.y),
    zoom: clampNum(rec.zoom, COVER_ZOOM_MIN, COVER_ZOOM_MAX, base.zoom),
  };
}

export interface FontConfig {
  enabled: boolean;
  source: FontSource;
  scope: FontScope;
  scale: number;
  r2CatalogUrl: string;
  r2FontId: string;
  localPath: string;
}

export interface CalDavConfig {
  enabled: boolean;
  serverUrl: string;
  username: string;
  calendarUrl: string;
  intervalMinutes: number;
  direction: CalDavDirection;
  allowRemoteDelete: boolean;
  allowLocalDelete: boolean;
}

export interface HolidaysConfig {
  enabled: boolean;
  sourceTemplate: string;
}

export interface KeepsakeJournalConfigSection {
  enabled: boolean;
  port: number;
  bindAddress: '127.0.0.1' | '0.0.0.0';
  reminderTime: string;
  notifyOnPanelChange: boolean;
  panelChangePolicy: 'high' | 'all';
  todoFilePath: string;
  todoFileWriteBack: boolean;
  coverImagePath: string;
  coverPosition: CoverPosition;
  timetableGridLines: boolean;
  font: FontConfig;
  holidays: HolidaysConfig;
  caldav: CalDavConfig;
}

export const KEEPSAKE_JOURNAL_DEFAULTS: KeepsakeJournalConfigSection = {
  enabled: false,
  port: 17820,
  bindAddress: '127.0.0.1',
  reminderTime: '08:30',
  notifyOnPanelChange: true,
  panelChangePolicy: 'high',
  todoFilePath: '',
  todoFileWriteBack: false,
  coverImagePath: '',
  coverPosition: { x: 50, y: 50, zoom: 1 },
  timetableGridLines: true,
  font: {
    enabled: false,
    source: 'r2',
    scope: 'all',
    scale: 1,
    r2CatalogUrl: DEFAULT_FONT_CATALOG,
    r2FontId: '',
    localPath: '',
  },
  holidays: { enabled: true, sourceTemplate: DEFAULT_HOLIDAY_SOURCE },
  caldav: {
    enabled: false,
    serverUrl: '',
    username: '',
    calendarUrl: '',
    intervalMinutes: 10,
    direction: 'push_only',
    allowRemoteDelete: false,
    allowLocalDelete: false,
  },
};

export function kjConfigGroup(language: string, dataDir?: string): ConfigGroup {
  const dict = createKeepsakeI18n(dataDir).resolve(language);
  const p = `worlds.${WORLD_ID}`;
  return {
    id: `world:${WORLD_ID}`,
    owner: `world:${WORLD_ID}`,
    schema: {
      type: 'object',
      title: dict['config.title'],
      properties: {
        [`${p}.port`]: {
          type: 'integer',
          title: dict['config.port.title'],
          description: dict['config.port.desc'],
          minimum: 0,
          maximum: 65535,
          'x-hot': false,
        },
        [`${p}.bindAddress`]: {
          type: 'string',
          title: dict['config.bindAddress.title'],
          description: dict['config.bindAddress.desc'],
          enum: ['127.0.0.1', '0.0.0.0'],
          'x-warning': true,
          'x-hot': false,
        },
        [`${p}.reminderTime`]: {
          type: 'string',
          title: dict['config.reminderTime.title'],
          description: dict['config.reminderTime.desc'],
          'x-hot': true,
        },
        [`${p}.notifyOnPanelChange`]: {
          type: 'boolean',
          title: dict['config.notifyOnPanelChange.title'],
          description: dict['config.notifyOnPanelChange.desc'],
          'x-hot': true,
        },
        [`${p}.panelChangePolicy`]: {
          type: 'string',
          title: dict['config.panelChangePolicy.title'],
          description: dict['config.panelChangePolicy.desc'],
          enum: ['high', 'all'],
          'x-hot': true,
        },
        [`${p}.todoFilePath`]: {
          type: 'string',
          title: dict['config.todoFilePath.title'],
          description: dict['config.todoFilePath.desc'],
          'x-hot': true,
        },
        [`${p}.todoFileWriteBack`]: {
          type: 'boolean',
          title: dict['config.todoFileWriteBack.title'],
          description: dict['config.todoFileWriteBack.desc'],
          'x-warning': true,
          'x-hot': true,
        },
        [`${p}.coverImagePath`]: {
          type: 'string',
          title: dict['config.coverImagePath.title'],
          description: dict['config.coverImagePath.desc'],
          'x-hot': true,
        },
        [`${p}.coverPosition.x`]: {
          type: 'number',
          title: dict['config.coverPosition.x.title'],
          description: dict['config.coverPosition.x.desc'],
          minimum: 0,
          maximum: 100,
          'x-hot': true,
        },
        [`${p}.coverPosition.y`]: {
          type: 'number',
          title: dict['config.coverPosition.y.title'],
          description: dict['config.coverPosition.y.desc'],
          minimum: 0,
          maximum: 100,
          'x-hot': true,
        },
        [`${p}.coverPosition.zoom`]: {
          type: 'number',
          title: dict['config.coverPosition.zoom.title'],
          description: dict['config.coverPosition.zoom.desc'],
          minimum: COVER_ZOOM_MIN,
          maximum: COVER_ZOOM_MAX,
          'x-hot': true,
        },
        [`${p}.timetableGridLines`]: {
          type: 'boolean',
          title: dict['config.timetableGridLines.title'],
          description: dict['config.timetableGridLines.desc'],
          'x-hot': true,
        },
        [`${p}.font.enabled`]: {
          type: 'boolean',
          title: dict['config.font.enabled.title'],
          description: dict['config.font.enabled.desc'],
          'x-hot': true,
        },
        [`${p}.font.scale`]: {
          type: 'number',
          title: dict['config.font.scale.title'],
          description: dict['config.font.scale.desc'],
          minimum: FONT_SCALE_MIN,
          maximum: FONT_SCALE_MAX,
          'x-hot': true,
        },
        [`${p}.font.source`]: {
          type: 'string',
          title: dict['config.font.source.title'],
          description: dict['config.font.source.desc'],
          enum: ['r2', 'local'],
          'x-hot': true,
        },
        [`${p}.font.r2CatalogUrl`]: {
          type: 'string',
          title: dict['config.font.r2CatalogUrl.title'],
          description: dict['config.font.r2CatalogUrl.desc'],
          'x-hot': true,
        },
        [`${p}.font.r2FontId`]: {
          type: 'string',
          title: dict['config.font.r2FontId.title'],
          description: dict['config.font.r2FontId.desc'],
          'x-hot': true,
        },
        [`${p}.font.localPath`]: {
          type: 'string',
          title: dict['config.font.localPath.title'],
          description: dict['config.font.localPath.desc'],
          'x-hot': true,
        },
        [`${p}.holidays.enabled`]: {
          type: 'boolean',
          title: dict['config.holidays.enabled.title'],
          description: dict['config.holidays.enabled.desc'],
          'x-hot': true,
        },
        [`${p}.holidays.sourceTemplate`]: {
          type: 'string',
          title: dict['config.holidays.sourceTemplate.title'],
          description: dict['config.holidays.sourceTemplate.desc'],
          'x-hot': true,
        },
        [`${p}.caldav.enabled`]: {
          type: 'boolean',
          title: dict['config.caldav.enabled.title'],
          'x-hot': false,
        },
        [`${p}.caldav.serverUrl`]: {
          type: 'string',
          title: dict['config.caldav.serverUrl.title'],
          'x-hot': false,
        },
        [`${p}.caldav.username`]: {
          type: 'string',
          title: dict['config.caldav.username.title'],
          'x-hot': false,
        },
        [`${p}.caldav.calendarUrl`]: {
          type: 'string',
          title: dict['config.caldav.calendarUrl.title'],
          'x-hot': false,
        },
        [`${p}.caldav.intervalMinutes`]: {
          type: 'integer',
          title: dict['config.caldav.intervalMinutes.title'],
          description: dict['config.caldav.intervalMinutes.desc'],
          minimum: 1,
          maximum: 1440,
          'x-hot': false,
        },
        [`${p}.caldav.direction`]: {
          type: 'string',
          title: dict['config.caldav.direction.title'],
          description: dict['config.caldav.direction.desc'],
          enum: ['push_only', 'pull_only', 'two_way'],
          'x-hot': true,
        },
        [`${p}.caldav.allowRemoteDelete`]: {
          type: 'boolean',
          title: dict['config.caldav.allowRemoteDelete.title'],
          description: dict['config.caldav.allowRemoteDelete.desc'],
          'x-warning': true,
          'x-hot': true,
        },
        [`${p}.caldav.allowLocalDelete`]: {
          type: 'boolean',
          title: dict['config.caldav.allowLocalDelete.title'],
          description: dict['config.caldav.allowLocalDelete.desc'],
          'x-warning': true,
          'x-hot': true,
        },
      },
    },
  };
}
