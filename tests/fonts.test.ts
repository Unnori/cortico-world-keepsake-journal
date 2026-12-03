import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { KEEPSAKE_JOURNAL } from '../src/definition.ts';
import { isAllowedFontUrl, parseFontCatalog } from '../src/fonts.ts';
import { journalHandler } from '../src/server.ts';
import { KeepsakeJournalWorld } from '../src/world.ts';
import { FakeHost } from './helpers/fake-host.ts';

let directory: string;
let worlds: KeepsakeJournalWorld[];

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'kj-fonts-'));
  worlds = [];
});

afterEach(async () => {
  await Promise.all(worlds.map((w) => w.stop()));
  await rm(directory, { recursive: true, force: true });
});

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function makeWorld(fontFetch?: typeof fetch) {
  const ctx = fakeWorldContext(KEEPSAKE_JOURNAL, { scratchDir: directory });
  ctx.cfg.port = 0;
  ctx.cfg.holidays.enabled = false;
  const world = new KeepsakeJournalWorld({ ...ctx, timezone: 'Asia/Shanghai' }, { fontFetch });
  worlds.push(world);
  return { world, ctx };
}

it('stays completely offline when optional font is disabled by default', async () => {
  let fetchCalls = 0;
  const { world } = makeWorld(async () => {
    fetchCalls++;
    throw new Error('should never fetch when font.enabled is false');
  });
  await world.start(new FakeHost());

  const invoke = world.webUi('zh').invoke!;
  const state = await invoke('journal', 'state', ['zh']) as { font: { enabled: boolean; ready: boolean; scope: string } };
  expect(state.font.enabled).toBe(false);
  expect(state.font.ready).toBe(false);
  expect(state.font.scope).toBe('all');
  expect(fetchCalls).toBe(0);
  await expect(invoke('journal', 'font_file', [])).rejects.toThrow();
});

it('downloads R2 OFL font on demand with SHA-256 verification, streams via $file, caches offline, and clears via StoragePart without touching locales', async () => {
  const goodBytes = Buffer.from('wOF2-fake-lxgw-wenkai-font-payload-bytes');
  const goodSha = sha256(goodBytes);
  const badBytes = Buffer.from('corrupted-payload');
  const expectedBadSha = sha256(Buffer.from('different-expected-content'));

  const catalogPayload = {
    schemaVersion: 1,
    baseUrl: 'https://fontsforletters.sqnori.com/',
    defaultFontId: 'yozai',
    revision: 'rev-1',
    fonts: [
      {
        id: 'wenkai',
        name: 'LXGWWenKaiMono-Medium.ttf',
        label: '霞鹜文楷等宽',
        enabled: true,
        url: `https://fontsforletters.sqnori.com/fonts/${goodSha}.woff2`,
        sha256: goodSha,
        bytes: goodBytes.byteLength,
        license: 'OFL-1.1',
        source: 'https://github.com/lxgw/LxgwWenKai',
        licenseUrl: 'https://fontsforletters.sqnori.com/licenses/wenkai.txt',
      },
      {
        id: 'tampered',
        name: 'Tampered.ttf',
        label: '被篡改样本',
        enabled: true,
        url: `https://fontsforletters.sqnori.com/fonts/${expectedBadSha}.woff2`,
        sha256: expectedBadSha,
        bytes: badBytes.byteLength,
        license: 'OFL-1.1',
        source: 'https://github.com/example/bad',
        licenseUrl: 'https://fontsforletters.sqnori.com/licenses/bad.txt',
      },
      {
        // Cross-origin URL must be stripped by catalog parser
        id: 'evil',
        name: 'Evil.ttf',
        label: '跨源样本',
        enabled: true,
        url: `https://evil.example.com/fonts/${goodSha}.woff2`,
        sha256: goodSha,
        bytes: goodBytes.byteLength,
        license: 'OFL-1.1',
      },
    ],
  };

  let fontDownloadCount = 0;
  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/catalog.json')) {
      return new Response(JSON.stringify(catalogPayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes(goodSha)) {
      fontDownloadCount++;
      return new Response(goodBytes, { status: 200, headers: { 'content-type': 'font/woff2' } });
    }
    if (url.includes(expectedBadSha)) {
      return new Response(badBytes, { status: 200, headers: { 'content-type': 'font/woff2' } });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;

  const { world } = makeWorld(mockFetch);
  await world.start(new FakeHost());
  const invoke = world.webUi('zh').invoke!;

  // Cross-origin URL rejected by parser
  const parsed = parseFontCatalog(catalogPayload, 'https://fontsforletters.sqnori.com/catalog.json');
  expect(parsed.fonts.map((f) => f.id)).toEqual(['wenkai', 'tampered']);
  expect(isAllowedFontUrl('http://evil.example.com/a.woff2')).toBe(false);
  expect(isAllowedFontUrl('https://fontsforletters.sqnori.com/catalog.json')).toBe(true);

  // Enable R2 font -> fetches catalog, defaults to LXGW WenKai, downloads + verifies SHA-256
  // Even if a legacy config or caller passes scope: 'display', it normalizes to full-page 'all'
  const applied = await invoke('journal', 'font_apply', [{ enabled: true, source: 'r2', scope: 'display' }]) as {
    ready: boolean;
    font: { activeLabel: string; rev: string; cachedCount: number; scope: string };
  };
  expect(applied.ready).toBe(true);
  expect(applied.font.scope).toBe('all');
  expect(applied.font.activeLabel).toBe('霞鹜文楷等宽');
  expect(applied.font.cachedCount).toBe(1);
  expect(fontDownloadCount).toBe(1);

  // Panel font_file returns Cortico native streaming $file descriptor
  const fileRes = await invoke('journal', 'font_file', []) as {
    $file: { mime: string; path: string; bytes: number; sha256: string };
  };
  expect(fileRes.$file.mime).toBe('font/woff2');
  expect(fileRes.$file.bytes).toBe(goodBytes.byteLength);
  expect(fileRes.$file.sha256).toBe(goodSha);
  expect(existsSync(fileRes.$file.path)).toBe(true);

  // Switching scope to 'all' reuses disk cache without re-downloading
  await invoke('journal', 'font_apply', [{ scope: 'all' }]);
  expect(fontDownloadCount).toBe(1);

  // Tampered SHA-256 payload is rejected cleanly
  await expect(invoke('journal', 'font_apply', [{ enabled: true, source: 'r2', r2FontId: 'tampered' }]))
    .rejects.toThrow(/SHA-256/);

  // Create a user locale override file & verify StoragePart.clear() cleans ONLY font cache
  const localesDir = join(world.store.directory, 'locales');
  await mkdir(localesDir, { recursive: true });
  const localeFile = join(localesDir, 'ja.json');
  await writeFile(localeFile, '{"ui.brand":"テスト"}', 'utf8');

  const fontStorage = world.webUi('zh').storage!.find((s) => s.key === 'keepsake-journal-fonts')!;
  expect(fontStorage.stat()).toContain('1');
  await fontStorage.clear!();
  expect(world.fonts.cacheStats().count).toBe(0);
  expect(existsSync(localeFile)).toBe(true);
});

it('auto-detects local assets/font.woff2 drop-in slot and streams via /api/font on mobile HTTP', async () => {
  const { world } = makeWorld();
  await world.start(new FakeHost());

  const localBytes = Buffer.from('wOF2-local-dropin-handwriting-font');
  const assetsDir = join(world.store.directory, 'assets');
  await mkdir(assetsDir, { recursive: true });
  await writeFile(join(assetsDir, 'font.woff2'), localBytes);

  const invoke = world.webUi('zh').invoke!;
  const res = await invoke('journal', 'font_apply', [{ enabled: true, source: 'local', scope: 'all' }]) as {
    ready: boolean;
    font: { localDropInName: string; activeLabel: string; scope: string };
  };
  expect(res.ready).toBe(true);
  expect(res.font.localDropInName).toBe('font.woff2');
  expect(res.font.activeLabel).toBe('font');
  expect(res.font.scope).toBe('all');

  // Verify mobile HTTP /api/font streams exact bytes with immutable cache header
  const handler = journalHandler({
    store: world.store,
    today: () => '2026-12-03',
    timezone: 'Asia/Shanghai',
    read: () => ({ ok: true }),
    mutate: (action, args) => world.execute(action, args, 'panel'),
    font: () => world.fonts.resolveReadyFontFile({
      enabled: true,
      source: 'local',
      scope: 'all',
      scale: 1,
      r2CatalogUrl: '',
      r2FontId: '',
      localPath: '',
    }),
  });

  const req = Object.assign(Readable.from([]), {
    url: '/api/font?v=testrev',
    method: 'GET',
    headers: { authorization: 'Bearer ' + world.store.token },
  });
  let status = 0;
  const headers: Record<string, string> = {};
  const chunks: Buffer[] = [];
  const sink = new PassThrough();
  sink.on('data', (c) => chunks.push(Buffer.from(c)));
  const mockRes = Object.assign(sink, {
    setHeader(k: string, v: string) { headers[k.toLowerCase()] = v; },
    writeHead(code: number, h: Record<string, string>) {
      status = code;
      for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v;
    },
  });

  await handler(req as unknown as IncomingMessage, mockRes as unknown as ServerResponse);
  expect(status).toBe(200);
  expect(headers['content-type']).toBe('font/woff2');
  expect(headers['cache-control']).toContain('immutable');
  expect(Buffer.concat(chunks).equals(localBytes)).toBe(true);
});
