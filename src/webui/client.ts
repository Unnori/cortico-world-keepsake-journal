import type { WebUiClientBundle, WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import { mountKeepsakeJournal } from '../ui/app.ts';
import { pickBrowserLocale } from '../ui/i18n.ts';
import type {
  AccessInfo, CalDavPolicySnapshot, CalendarMonthPayload, CoverPosition, FontApplyPatch, FontCatalogResponse, FontSnapshot,
  JournalAdapter, JournalSnapshot, SyncStatusView, UiPrefsSnapshot,
} from '../ui/types.ts';
import type { HolidayStatus } from '../holidays.ts';
import './webui.css';

function readHostColorMode(doc: Document): 'light' | 'dark' {
  const mode = doc.documentElement.dataset.colorMode;
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function parseRgbChannels(raw: string): [number, number, number] | null {
  const s = raw.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)/.exec(s);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = (v: number) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * Matches Cortico's own primary buttons: crisp pure white `#ffffff` on standard/warm accents
 * (Crab-Daisy terracotta, Mint light, Navigator light, deep custom tones), switching to dark
 * `--on-accent` ink only when the host accent is neon/pastel bright (L > 0.44, e.g. Mint/Navigator dark).
 */
function syncHostAccentContrast(doc: Document, hostRoot: HTMLElement) {
  const win = doc.defaultView;
  if (!win) return;
  const accent = win.getComputedStyle(doc.documentElement).getPropertyValue('--accent');
  const rgb = parseRgbChannels(accent);
  hostRoot.style.setProperty(
    '--mtj-host-on-accent',
    rgb && relativeLuminance(rgb) > 0.44 ? 'var(--on-accent, #111820)' : '#ffffff',
  );
}

function mount(ctx: WebUiPanelContext) {
  const doc = ctx.root.ownerDocument;
  const dict = pickBrowserLocale(ctx.language);
  let theme: 'light' | 'dark' = readHostColorMode(doc);
  let themeListener: ((next: 'light' | 'dark') => void) | undefined;
  let coverCache: { rev: string; url: string } | null = null;
  let fontCache: { rev: string; buffer: ArrayBuffer } | null = null;
  syncHostAccentContrast(doc, ctx.root);

  const revokeCover = () => {
    if (coverCache) {
      URL.revokeObjectURL(coverCache.url);
      coverCache = null;
    }
  };
  ctx.own({
    dispose: () => {
      revokeCover();
      fontCache = null;
    },
  });

  if (typeof MutationObserver !== 'undefined') {
    const observer = new MutationObserver(() => {
      syncHostAccentContrast(doc, ctx.root);
      const next = readHostColorMode(doc);
      if (next !== theme) {
        theme = next;
        themeListener?.(next);
      }
    });
    observer.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: ['data-color-mode', 'data-theme-scheme', 'style'],
    });
    ctx.own({ dispose: () => observer.disconnect() });
  }

  const adapter: JournalAdapter = {
    mode: 'host',
    language: ctx.language,
    signal: ctx.signal,
    getTheme: () => theme,
    setTheme: (next) => {
      theme = next;
      ctx.memo.set('theme', next);
    },
    onHostThemeChange: (cb) => {
      themeListener = cb;
    },
    getMemo: <T,>(key: string, fallback: T) => ctx.memo.get<T>(key, fallback),
    setMemo: (key: string, value: unknown) => ctx.memo.set(key, value),
    loadCoverUrl: async (rev: string) => {
      if (!rev) {
        revokeCover();
        return null;
      }
      if (coverCache && coverCache.rev === rev) return coverCache.url;
      try {
        const blob = await ctx.invokeBinary('cover_image');
        if (ctx.signal.aborted) return null;
        revokeCover();
        const url = URL.createObjectURL(blob);
        coverCache = { rev, url };
        return url;
      } catch {
        return null;
      }
    },
    loadFontBuffer: async (rev: string) => {
      if (!rev) {
        fontCache = null;
        return null;
      }
      if (fontCache && fontCache.rev === rev) return fontCache.buffer;
      try {
        const blob = await ctx.invokeBinary('font_file');
        if (ctx.signal.aborted) return null;
        const buffer = await blob.arrayBuffer();
        if (ctx.signal.aborted) return null;
        fontCache = { rev, buffer };
        return buffer;
      } catch {
        return null;
      }
    },
    getState: () => ctx.invoke<JournalSnapshot>('state', [ctx.language]),
    getCalendar: (year, month) => ctx.invoke<CalendarMonthPayload>('calendar', [year, month]),
    mutate: async (method, args) => {
      const result = await ctx.invoke('mutate', [method, args]);
      if (!ctx.signal.aborted) void ctx.refresh();
      return result;
    },
    syncNow: async () => {
      const res = await ctx.invoke<SyncStatusView & { pulled?: number; pushed?: number; conflicts?: number; message?: string }>('sync_now');
      if (!ctx.signal.aborted) void ctx.refresh();
      return res;
    },
    refreshHolidays: (year) => ctx.invoke<HolidayStatus>('refresh_holidays', year === undefined ? [] : [year]),
    resolveConflict: async (id, choice) => {
      const res = await ctx.invoke('resolve_conflict', [id, choice]);
      if (!ctx.signal.aborted) void ctx.refresh();
      return res;
    },
    toast: (message, tone = 'ok') => {
      ctx.ui.toast(message, tone);
    },
    confirm: (title, body, danger = false) => ctx.ui.confirm({ title, body, danger }),
    copyText: async (text, okMessage = dict['ui.copy.ok']) => {
      try {
        await navigator.clipboard.writeText(text);
        ctx.ui.toast(okMessage, 'ok');
      } catch {
        ctx.ui.drawer(dict['ui.copy.manualTitle'], text);
      }
    },
    scheduleRefresh: (fn, ms) => {
      ctx.interval(fn, ms);
    },
    admin: {
      getAccess: () => ctx.invoke<AccessInfo>('access'),
      resetToken: () => ctx.invoke<AccessInfo>('reset_token'),
      pickTodoFile: () => ctx.pickPath({
        kind: 'file',
        title: dict['ui.picker.todoFile'],
        extensions: ['.md', '.txt'],
      }),
      saveTodoFileConfig: async (values) => {
        const patch: Record<string, string | boolean> = {};
        if (values.path !== undefined) patch['worlds.keepsake-journal.todoFilePath'] = values.path;
        if (values.writeBack !== undefined) patch['worlds.keepsake-journal.todoFileWriteBack'] = values.writeBack;
        if (Object.keys(patch).length) await ctx.setConfig('world:keepsake-journal', patch);
      },
      syncTodoFileNow: async () => {
        const snap = await ctx.invoke<JournalSnapshot>('sync_todo_file', [ctx.language]);
        if (!ctx.signal.aborted) void ctx.refresh();
        return snap;
      },
      pickCoverImage: () => ctx.pickPath({
        kind: 'file',
        title: dict['ui.picker.coverImage'],
        extensions: ['.webp', '.png', '.jpg', '.jpeg', '.svg'],
      }),
      saveCoverImageConfig: async (path) => {
        await ctx.setConfig('world:keepsake-journal', { 'worlds.keepsake-journal.coverImagePath': path });
        if (!path) revokeCover();
      },
      clearCoverImage: async () => {
        const res = await ctx.invoke<{ cleared: boolean; pos: CoverPosition }>('cover_clear');
        revokeCover();
        return res;
      },
      saveCoverPosition: (pos: Partial<CoverPosition>) =>
        ctx.invoke<{ saved: boolean; pos: CoverPosition }>('cover_position', [pos]),
      saveUiPrefs: (patch: Partial<UiPrefsSnapshot>) =>
        ctx.invoke<{ saved: boolean; uiPrefs: UiPrefsSnapshot }>('ui_prefs', [patch]),
      getFontCatalog: (mode) => ctx.invoke<FontCatalogResponse>('font_catalog', mode === undefined ? [] : [mode]),
      applyFontConfig: async (patch: FontApplyPatch) => {
        const res = await ctx.invoke<{ saved: boolean; ready: boolean; warning?: string; font: FontSnapshot; cachedShas: string[] }>('font_apply', [patch]);
        if (!res.ready || fontCache?.rev !== res.font.rev) fontCache = null;
        return res;
      },
      clearFontCache: async () => {
        const res = await ctx.invoke<{ cleared: number; bytes: number; font: FontSnapshot }>('font_clear_cache');
        fontCache = null;
        if (!ctx.signal.aborted) void ctx.refresh();
        return res;
      },
      pickFontFile: () => ctx.pickPath({
        kind: 'file',
        title: dict['ui.picker.fontFile'],
        extensions: ['.woff2', '.ttf', '.otf', '.woff'],
      }),
      saveCaldavPassword: async (password) => {
        await ctx.invoke('save_password', [password]);
      },
      saveCaldavPolicy: async (patch: Partial<CalDavPolicySnapshot>) => {
        return ctx.invoke<{ saved: boolean; policy: CalDavPolicySnapshot }>('caldav_policy', [patch]);
      },
      testCaldav: () => ctx.invoke<{ calendars: Array<{ url: string; name: string }> }>('test_caldav'),
      selectCalendar: async (calendarUrl) => {
        await ctx.invoke('select_calendar', [calendarUrl]);
      },
    },
  };

  mountKeepsakeJournal(ctx.root, adapter);
}

export default { panels: { journal: { mount } } } satisfies WebUiClientBundle;
