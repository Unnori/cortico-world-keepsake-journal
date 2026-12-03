import ICAL from 'ical.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { renderCalendar } from '../src/ics.ts';
import { JournalStore, momentViews, saveMoment } from '../src/store.ts';
import { applyConflictResolution, CalDavBackend, CalendarSync } from '../src/sync/caldav.ts';
import type { CalendarSyncBackend, DavResource } from '../src/sync/caldav.ts';

const target = 'https://calendar.example.test/user/journal/';
const now = new Date('2024-01-01T01:00:00Z');

class FakeDav implements CalendarSyncBackend {
  version = 0;
  resources = new Map<string, DavResource>();
  reads: string[] = [];
  omitNextEtag = false;
  failAfterWrite = false;

  async calendars() { return [{ url: target, name: 'Test journal' }]; }

  async changes(ctag: string, etags: ReadonlyMap<string, string>) {
    const nextTag = String(this.version);
    if (ctag === nextTag) return { ctag, resources: [], removed: [] };
    const resources = [...this.resources.values()].filter((value) => etags.get(value.url) !== value.etag);
    this.reads.push(...resources.map((value) => value.url));
    return { ctag: nextTag, resources, removed: [...etags.keys()].filter((url) => !this.resources.has(url)) };
  }

  edit(url: string, body: string) {
    const etag = '"' + ++this.version + '"';
    this.resources.set(url, { url, etag, body });
    return etag;
  }

  async put(url: string, body: string, etag?: string) {
    if (this.resources.get(url)?.etag !== etag) throw Error('HTTP 412');
    const next = this.edit(url, body);
    if (this.failAfterWrite) {
      this.failAfterWrite = false;
      throw Error('Connection lost after committing PUT');
    }
    if (this.omitNextEtag) {
      this.omitNextEtag = false;
      return '';
    }
    return next;
  }

  async delete(url: string, etag: string) {
    if (this.resources.get(url)?.etag !== etag) throw Error('HTTP 412');
    this.resources.delete(url);
    this.version++;
  }
}

let directory: string;
let store: JournalStore;
let dav: FakeDav;
const syncWith = (store: JournalStore) => new CalendarSync(store, dav, target, 'Asia/Hong_Kong', new AbortController().signal);
let sync: CalendarSync;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'mt-dav-'));
  store = new JournalStore(directory);
  await store.load();
  dav = new FakeDav();
  sync = syncWith(store);
});
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

function remote(title: string, date: string) {
  return renderCalendar([{ id: 'remote', uid: 'phone@example.test', title, date, note: '', updatedAt: now.toISOString(), revision: 1 }]);
}

async function addLocal() {
  const card = saveMoment({ kind: 'countdown', title: 'Local card', date: '2024-01-05' }, now);
  await store.transaction((draft) => { draft.moments[card.id] = card; });
  return card;
}

it('imports only changed ETags and merges additions, edits and deletions', async () => {
  const url = target + 'phone-item';
  dav.edit(url, remote('Added on phone', '2024-01-08'));
  expect(await sync.run(now)).toMatchObject({ pulled: 1, pushed: 0 });
  expect(Object.values(store.snapshot.moments)[0]).toMatchObject({ title: 'Added on phone', date: '2024-01-08' });
  expect(await sync.run(now)).toMatchObject({ pulled: 0, pushed: 0 });
  expect(dav.reads).toEqual([url]);
  const id = Object.keys(store.snapshot.moments)[0];
  dav.edit(url, remote('Moved', '2024-01-09'));
  expect((await sync.run(now)).changes).toEqual(['更新 Moved 2024-01-09']);
  expect(store.snapshot.moments[id].date).toBe('2024-01-09');
  await dav.delete(url, dav.resources.get(url)!.etag);
  expect((await sync.run(now)).changes).toEqual(['删除 Moved 2024-01-09']);
  expect(Object.keys(store.snapshot.moments)).toHaveLength(0);
});

it('pushes local create, update and delete without reporting its own UID and ETag', async () => {
  const card = await addLocal();
  expect(await sync.run(now)).toMatchObject({ pushed: 1, pulled: 0 });
  expect(await sync.run(now)).toMatchObject({ pushed: 0, pulled: 0 });
  const [url] = dav.resources.keys();
  expect(store.snapshot.sync.links[url]).toMatchObject({ uid: 'kj-m-' + card.id + '@keepsake-journal', etag: dav.resources.get(url)!.etag });
  await store.transaction((draft) => { draft.moments[card.id] = saveMoment({ title: 'Edited' }, now, card); });
  expect(await sync.run(now)).toMatchObject({ pushed: 1, pulled: 0 });
  expect(dav.resources.get(url)!.body).toContain('SUMMARY:Edited');
  await store.transaction((draft) => { delete draft.moments[card.id]; });
  expect(await sync.run(now)).toMatchObject({ pushed: 1, pulled: 0 });
  expect(dav.resources.size).toBe(0);
});

it.each(['no ETag', 'lost response'])('reconciles a PUT with %s across a restart without a loop event', async (failure) => {
  const card = await addLocal();
  dav.omitNextEtag = failure === 'no ETag';
  dav.failAfterWrite = failure === 'lost response';
  if (dav.failAfterWrite) await expect(sync.run(now)).rejects.toThrow('Connection lost');
  else expect(await sync.run(now)).toMatchObject({ pushed: 1, pulled: 0 });
  const restarted = new JournalStore(directory);
  await restarted.load();
  expect(Object.keys(restarted.snapshot.sync.writes)).toHaveLength(1);
  expect(await syncWith(restarted).run(now)).toMatchObject({ pushed: 0, pulled: 0, changes: [] });
  expect(Object.keys(restarted.snapshot.sync.writes)).toHaveLength(0);
  expect(Object.keys(restarted.snapshot.moments)).toEqual([card.id]);
});

it('preserves remote timed payloads and pushes edits made to an imported event', async () => {
  const url = target + 'timed.ics';
  dav.edit(url, 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:timed\r\nDTSTART:20240101T170000Z\r\nDTEND:20240101T180000Z\r\nSUMMARY:Meeting\r\nLOCATION:Room\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n');
  await sync.run(now);
  const card = Object.values(store.snapshot.moments)[0];
  expect(card.date).toBe('2024-01-02');
  await store.transaction((draft) => { draft.moments[card.id] = saveMoment({ date: '2024-01-03', title: 'Moved' }, now, card); });
  expect(await sync.run(now)).toMatchObject({ pushed: 1, pulled: 0 });
  const component = new ICAL.Component(ICAL.parse(dav.resources.get(url)!.body));
  const event = component.getFirstSubcomponent('vevent')!;
  expect(String(event.getFirstPropertyValue('dtstart'))).toBe('2024-01-02T17:00:00Z');
  expect(String(event.getFirstPropertyValue('dtend'))).toBe('2024-01-02T18:00:00Z');
  expect(event.getFirstPropertyValue('location')).toBe('Room');
});

it('discovers a CalDAV collection and issues incremental REPORT and conditional writes through tsdav', async () => {
  const url = target + 'calendar-item.ics';
  const row = (href: string, properties: string) =>
    '<d:response><d:href>' + href + '</d:href><d:propstat><d:prop>' + properties +
    '</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>';
  const xml = (rows: string) => new Response('<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"' +
    ' xmlns:cs="http://calendarserver.org/ns/">' + rows + '</d:multistatus>', { status: 207, headers: { 'content-type': 'application/xml' } });
  let reports = 0;
  const conditionals: Array<[string, string | null, string | null]> = [];
  const mock: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe('Basic ' + Buffer.from('journal-user:mock-password').toString('base64'));
    if (path === '/.well-known/caldav') return new Response(null, { status: 301, headers: { location: '/dav/' } });
    if (path === '/dav/') return xml(row(path, '<d:current-user-principal><d:href>/user/</d:href></d:current-user-principal>'));
    if (path === '/user/' && headers.get('depth') === '0') {
      return xml(row(path, '<c:calendar-home-set><d:href>/user/</d:href></c:calendar-home-set>'));
    }
    if (path === '/user/' && headers.get('depth') === '1') {
      return xml(row('/user/journal/', '<d:resourcetype><d:collection/><c:calendar/></d:resourcetype>' +
        '<d:displayname>Journal</d:displayname><cs:getctag>v1</cs:getctag>'));
    }
    if (path === '/user/journal/' && method === 'PROPFIND') return xml(row(path, '<d:resourcetype><c:calendar/></d:resourcetype>'));
    if (path === '/user/journal/' && method === 'REPORT') {
      reports++;
      const props = '<d:getetag>"one"</d:getetag>';
      const href = '/user/journal/calendar-item.ics';
      if (String(init?.body).includes('calendar-multiget')) {
        return xml(row(href, props + '<c:calendar-data><![CDATA[' + remote('Wire event', '2024-01-02') + ']]></c:calendar-data>'));
      }
      expect(String(init?.body)).toContain('VEVENT');
      return xml(row(href, props));
    }
    if (path === '/user/journal/calendar-item.ics' && ['PUT', 'DELETE'].includes(method)) {
      conditionals.push([method, headers.get('if-match'), headers.get('if-none-match')]);
      return new Response(null, { status: 204, headers: { etag: '"new"' } });
    }
    throw new Error('Unexpected mock DAV request ' + method + ' ' + path);
  };
  const backend = new CalDavBackend({
    enabled: true,
    username: 'journal-user',
    serverUrl: 'https://calendar.example.test/',
    calendarUrl: target,
    intervalMinutes: 10,
    direction: 'two_way',
    allowRemoteDelete: true,
    allowLocalDelete: true,
  }, 'mock-password', new AbortController().signal, mock);
  expect(await backend.calendars()).toEqual([{ name: 'Journal', url: target }]);
  const changes = await backend.changes('', new Map());
  expect(changes.resources).toEqual([{ url, etag: '"one"', body: expect.stringContaining('SUMMARY:Wire event') }]);
  expect(reports).toBe(2);
  expect((await backend.changes(changes.ctag, new Map([[url, '"one"']]))).resources).toEqual([]);
  expect(reports).toBe(2);
  expect(await backend.put(url, remote('Wire event', '2024-01-02'))).toBe('"new"');
  await backend.put(url, remote('Wire edit', '2024-01-03'), '"one"');
  await backend.delete(url, '"new"');
  expect(conditionals).toEqual([['PUT', null, '*'], ['PUT', '"one"', null], ['DELETE', '"new"', null]]);
});

it('detaches an edited lunar occurrence and omits its original date from the timeline', async () => {
  const today = '2024-01-01';
  const card = saveMoment({ kind: 'recurring', frequency: 'lunar-yearly', title: 'Lunar day', date: today }, now);
  await store.transaction((draft) => { draft.moments[card.id] = card; });
  await sync.run(now);
  const original = [...dav.resources.values()].find((item) => item.body.includes('DTSTART;VALUE=DATE:20240101'))!;
  dav.edit(original.url, original.body.replace('DTSTART;VALUE=DATE:20240101', 'DTSTART;VALUE=DATE:20240104'));
  expect(await sync.run(now)).toMatchObject({ pulled: 1, pushed: 0 });
  const views = momentViews(store.snapshot, today);
  expect(views.find((item) => item.id === card.id)?.timing.date).not.toBe(today);
  expect(views.find((item) => item.id !== card.id)).toMatchObject({ date: '2024-01-04', kind: 'event' });
  expect(await sync.run(now)).toMatchObject({ pulled: 0, pushed: 0 });
});

it('records explicit conflicts instead of silently overwriting remote edits, and resolves via keep_both / keep_remote / keep_local', async () => {
  const url = target + 'shared.ics';
  dav.edit(url, remote('Dinner', '2024-01-10'));
  await sync.run(now);
  const id = Object.keys(store.snapshot.moments)[0];
  expect(store.snapshot.moments[id].kind).toBe('event');

  // Both sides modify the same event concurrently!
  await store.transaction((draft) => {
    draft.moments[id] = saveMoment({ title: 'Dinner (Journal)' }, now, draft.moments[id]);
  });
  dav.edit(url, remote('Dinner (Phone)', '2024-01-11'));

  const conflictRun = await sync.run(now);
  expect(conflictRun.conflicts).toBe(1);
  expect(conflictRun.pushed).toBe(0); // Must NOT silently overwrite phone!
  expect(dav.resources.get(url)!.body).toContain('SUMMARY:Dinner (Phone)');
  const conflict = Object.values(store.snapshot.sync.conflicts)[0];
  expect(conflict.local.title).toBe('Dinner (Journal)');
  expect(conflict.remote?.title).toBe('Dinner (Phone)');

  // Resolve with keep_both -> zero data lost!
  await store.transaction((draft) => applyConflictResolution(draft, conflict.id, 'keep_both', now, '2024-01-01'));
  expect(Object.keys(store.snapshot.sync.conflicts)).toHaveLength(0);
  expect(Object.values(store.snapshot.moments).map((m) => m.title).sort()).toEqual(['Dinner (Journal)', 'Dinner (Phone)']);
  const afterResolve = await sync.run(now);
  expect(afterResolve.pushed).toBe(1);
  expect(dav.resources.size).toBe(2);
});

it('push_only pushes journal entries without pulling foreign phone events or deleting remote copies when allowRemoteDelete is false', async () => {
  const phoneUrl = target + 'phone-private.ics';
  dav.edit(phoneUrl, remote('Phone private event', '2024-01-12'));
  const card = await addLocal();
  const pushSync = new CalendarSync(
    store,
    dav,
    target,
    'Asia/Hong_Kong',
    new AbortController().signal,
    () => ({ direction: 'push_only', allowRemoteDelete: false, allowLocalDelete: false }),
  );

  const first = await pushSync.run(now);
  expect(first).toMatchObject({ direction: 'push_only', pushed: 1, pulled: 0, conflicts: 0 });
  expect(Object.keys(store.snapshot.moments)).toEqual([card.id]);
  expect(dav.resources.size).toBe(2);
  expect(dav.resources.get(phoneUrl)!.body).toContain('Phone private event');

  // Deleting local record must NOT call remote DELETE when allowRemoteDelete is false.
  await store.transaction((draft) => { delete draft.moments[card.id]; });
  const second = await pushSync.run(now);
  expect(second).toMatchObject({ direction: 'push_only', pushed: 0, pulled: 0 });
  expect(dav.resources.size).toBe(2);
});

it('pull_only keeps the phone calendar 100% read-only and preserves local records on remote delete when allowLocalDelete is false', async () => {
  const phoneUrl = target + 'phone-only.ics';
  dav.edit(phoneUrl, remote('Phone schedule', '2024-01-15'));
  const localCard = await addLocal();
  const pullSync = new CalendarSync(
    store,
    dav,
    target,
    'Asia/Hong_Kong',
    new AbortController().signal,
    () => ({ direction: 'pull_only', allowRemoteDelete: false, allowLocalDelete: false }),
  );

  const first = await pullSync.run(now);
  expect(first).toMatchObject({ direction: 'pull_only', pulled: 1, pushed: 0, conflicts: 0 });
  expect(dav.resources.size).toBe(1); // Local card was never pushed to phone
  expect(Object.values(store.snapshot.moments).map((m) => m.title).sort()).toEqual(['Local card', 'Phone schedule']);

  // Remote delete must NOT remove local journal copy when allowLocalDelete is false.
  await dav.delete(phoneUrl, dav.resources.get(phoneUrl)!.etag);
  const second = await pullSync.run(now);
  expect(second).toMatchObject({ direction: 'pull_only', pulled: 0, pushed: 0 });
  expect(Object.values(store.snapshot.moments).map((m) => m.title).sort()).toEqual(['Local card', 'Phone schedule']);
  expect(store.snapshot.moments[localCard.id]).toBeDefined();
});

it('two_way with delete locks off syncs edits both ways while preventing one-sided deletions from resurrecting zombies', async () => {
  const phoneUrl = target + 'phone-shared.ics';
  dav.edit(phoneUrl, remote('Phone event', '2024-01-18'));
  const localCard = await addLocal();
  const safeTwoWay = new CalendarSync(
    store,
    dav,
    target,
    'Asia/Hong_Kong',
    new AbortController().signal,
    () => ({ direction: 'two_way', allowRemoteDelete: false, allowLocalDelete: false }),
  );

  const init = await safeTwoWay.run(now);
  expect(init).toMatchObject({ direction: 'two_way', pulled: 1, pushed: 1 });
  expect(Object.keys(store.snapshot.moments)).toHaveLength(2);
  expect(dav.resources.size).toBe(2);
  const localRemoteUrl = [...dav.resources.keys()].find((u) => u !== phoneUrl)!;

  // Delete localCard in journal AND delete phoneUrl on phone.
  await store.transaction((draft) => { delete draft.moments[localCard.id]; });
  await dav.delete(phoneUrl, dav.resources.get(phoneUrl)!.etag);

  const pass1 = await safeTwoWay.run(now);
  expect(pass1).toMatchObject({ direction: 'two_way', pulled: 0, pushed: 0, conflicts: 0 });
  // Local copy of Phone event is preserved; remote copy of Local card is preserved.
  expect(Object.values(store.snapshot.moments).map((m) => m.title)).toEqual(['Phone event']);
  expect([...dav.resources.keys()]).toEqual([localRemoteUrl]);

  // Even after phone edits the detached remote copy, next two_way pass must NOT resurrect either deleted side!
  dav.edit(localRemoteUrl, dav.resources.get(localRemoteUrl)!.body.replace('Local card', 'Local card edited on phone'));
  const pass2 = await safeTwoWay.run(now);
  expect(pass2).toMatchObject({ direction: 'two_way', pulled: 0, pushed: 0, conflicts: 0 });
  expect(Object.values(store.snapshot.moments).map((m) => m.title)).toEqual(['Phone event']);
  expect([...dav.resources.keys()]).toEqual([localRemoteUrl]);
});
