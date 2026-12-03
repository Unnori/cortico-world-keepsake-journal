import { createHash, randomUUID } from 'node:crypto';
import ICAL from 'ical.js';
import { createDAVClient } from 'tsdav';
import type { CalDavConfig, CalDavDirection } from '../config.ts';
import { isCivilDate, localClock, localDateTimeToUtc, lunarAnchor } from '../date-calc.ts';
import { calendarEvents, renderCalendar } from '../ics.ts';
import type { CalendarEvent } from '../ics.ts';
import { JournalError } from '../model.ts';
import type { CalendarLink, JournalState, LocalTime, Moment, SyncConflict } from '../model.ts';
import { removeMoment } from '../store.ts';
import type { JournalStore } from '../store.ts';

export interface DavResource { url: string; etag: string; body: string }
export interface CalendarInfo { url: string; name: string }
interface CalendarChanges { ctag: string; resources: DavResource[]; removed: string[] }
export interface CalendarSyncBackend {
  calendars(): Promise<CalendarInfo[]>;
  changes(ctag: string, etags: ReadonlyMap<string, string>): Promise<CalendarChanges>;
  put(url: string, body: string, etag?: string): Promise<string>;
  delete(url: string, etag: string): Promise<void>;
}

function endpoint(value: string): URL {
  const url = new URL(value);
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) ||
    url.username || url.password || url.hash) {
    throw new Error('Use an HTTPS CalDAV URL, or HTTP on loopback.');
  }
  return url;
}

function registrableDomain(hostname: string): string {
  const parts = hostname.toLowerCase().split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const twoPartTlds = new Set(['co.uk', 'com.cn', 'net.cn', 'org.cn', 'com.hk', 'co.jp']);
  const lastTwo = parts.slice(-2).join('.');
  return twoPartTlds.has(lastTwo) && parts.length >= 3 ? parts.slice(-3).join('.') : lastTwo;
}

function allowedCalDavHost(server: URL, target: URL): boolean {
  if (target.origin === server.origin) return true;
  if (server.protocol !== 'https:' || target.protocol !== 'https:') return false;
  if (target.port && target.port !== server.port) return false;
  // Allow provider shard/subdomain redirects sharing the same registrable domain (e.g. p*-caldav.icloud.com, dav.qq.com).
  return registrableDomain(server.hostname) === registrableDomain(target.hostname);
}

const davText = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : typeof value === 'object' && value !== null && '_text' in value && typeof value._text === 'string'
      ? value._text
      : '';

const canonicalResourceKey = (raw: string) => {
  try {
    const u = new URL(raw);
    return u.origin + decodeURIComponent(u.pathname);
  } catch {
    return raw;
  }
};

export class CalDavBackend implements CalendarSyncBackend {
  constructor(
    private readonly config: CalDavConfig,
    private readonly password: string,
    private readonly signal: AbortSignal,
    private readonly request: typeof fetch = fetch,
  ) {}

  private connection?: ReturnType<typeof createDAVClient>;

  private client() {
    this.connection ??= this.connect().catch((error) => {
      this.connection = undefined;
      throw error;
    });
    return this.connection;
  }

  private async connect() {
    if (!this.config.username || !this.password) throw new Error('CalDAV username and password are required.');
    const server = endpoint(this.config.serverUrl);
    const signal = this.signal;
    return createDAVClient({
      serverUrl: server.href,
      credentials: { username: this.config.username, password: this.password },
      authMethod: 'Basic',
      defaultAccountType: 'caldav',
      fetch: (input, init) => {
        const url = endpoint(typeof input === 'string' || input instanceof URL ? String(input) : input.url);
        if (!allowedCalDavHost(server, url)) {
          throw new Error('CalDAV discovery left the configured server domain. Use the calendar server’s direct address.');
        }
        return this.request(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
      },
    });
  }

  async calendars() {
    const client = await this.client();
    return (await client.fetchCalendars())
      .filter((calendar) => !calendar.components?.length || calendar.components.includes('VEVENT'))
      .map((calendar) => ({ url: endpoint(calendar.url).href, name: davText(calendar.displayName) || calendar.url }));
  }

  async changes(ctag: string, etags: ReadonlyMap<string, string>): Promise<CalendarChanges> {
    const client = await this.client();
    const target = collectionUrl(this.config.calendarUrl);
    const calendar = (await client.fetchCalendars()).find((item) => collectionUrl(item.url) === target);
    if (!calendar) throw new Error('The selected CalDAV calendar was not found.');
    const currentTag = calendar.ctag ?? '';
    if (currentTag && currentTag === ctag) return { ctag, resources: [], removed: [] };
    const entries = await client.calendarQuery({
      url: target, depth: '1', props: { 'd:getetag': {} },
      filters: { 'comp-filter': { _attributes: { name: 'VCALENDAR' }, 'comp-filter': { _attributes: { name: 'VEVENT' } } } },
    });
    const remote = new Map(entries.filter((entry) => entry.href && new URL(entry.href, target).href !== target).map((entry) => {
      const url = resourceUrl(entry.href!, target);
      const etag = davText(entry.props?.getetag);
      if (!etag) throw new Error('CalDAV resource is missing ETag.');
      return [url, etag] as const;
    }));
    const changed = [...remote].filter(([url, tag]) => etags.get(url) !== tag).map(([url]) => url);
    const resources: DavResource[] = [];
    const vanished: string[] = [];
    for (let i = 0; i < changed.length; i += 100) {
      const batch = changed.slice(i, i + 100);
      const batchKeys = new Map(batch.map((u) => [canonicalResourceKey(u), u]));
      const objects = await client.fetchCalendarObjects({ calendar, objectUrls: batch, urlFilter: () => true });
      const seenKeys = new Set<string>();
      for (const object of objects) {
        const url = resourceUrl(object.url, target);
        const key = canonicalResourceKey(url);
        const requestedUrl = batchKeys.get(key);
        if (!object.etag || typeof object.data !== 'string' || !requestedUrl) continue;
        seenKeys.add(key);
        resources.push({ url: requestedUrl, etag: object.etag, body: object.data });
      }
      for (const [key, requestedUrl] of batchKeys) {
        if (!seenKeys.has(key) && etags.has(requestedUrl)) vanished.push(requestedUrl);
      }
    }
    const removed = [...new Set([...[...etags.keys()].filter((url) => !remote.has(url)), ...vanished])];
    return { ctag: currentTag, resources, removed };
  }

  async put(url: string, body: string, etag?: string) {
    const client = await this.client();
    const target = collectionUrl(this.config.calendarUrl);
    resourceUrl(url, target);
    const response = etag
      ? await client.updateCalendarObject({ calendarObject: { url, data: body, etag } })
      : await client.createCalendarObject({ calendar: { url: target }, filename: new URL(url).pathname.split('/').at(-1)!, iCalString: body });
    if (!response.ok) throw new Error('CalDAV PUT returned HTTP ' + response.status + '.');
    const returned = response.headers.get('etag');
    return returned || '';
  }

  async delete(url: string, etag: string) {
    const client = await this.client();
    resourceUrl(url, collectionUrl(this.config.calendarUrl));
    const response = await client.deleteCalendarObject({ calendarObject: { url, etag } });
    if (!response.ok && response.status !== 404) throw new Error('CalDAV DELETE returned HTTP ' + response.status + '.');
  }
}

export function collectionUrl(value: string) {
  const url = endpoint(value);
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.href;
}

function resourceUrl(value: string, target: string) {
  const url = new URL(value, target);
  const collection = new URL(target);
  if (url.origin !== collection.origin || !url.pathname.startsWith(collection.pathname) || url.username || url.password) {
    throw new Error('CalDAV resource is outside the selected calendar.');
  }
  return url.href;
}

function toLocalClockFromIcal(
  time: ICAL.Time,
  property: ICAL.Property | null,
  component: ICAL.Component,
  timezone: string,
): { date: string; time?: LocalTime } {
  const wallDate = time.toString().slice(0, 10);
  if (time.isDate) return { date: wallDate };
  const tzid = property?.getParameter('tzid');
  if (time.zone === ICAL.Timezone.utcTimezone) {
    const clock = localClock(time.toJSDate(), timezone);
    return { date: clock.date, time: clock.time };
  }
  if (typeof tzid === 'string' && tzid !== timezone) {
    const zone = component.getAllSubcomponents('vtimezone').find((z) => z.getFirstPropertyValue('tzid') === tzid);
    if (zone) {
      const typed = time.clone();
      typed.zone = new ICAL.Timezone({ component: zone, tzid });
      const clock = localClock(typed.toJSDate(), timezone);
      return { date: clock.date, time: clock.time };
    }
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return { date: wallDate, time: `${pad(time.hour)}:${pad(time.minute)}` };
}

function parse(body: string, timezone: string) {
  const component = new ICAL.Component(ICAL.parse(body));
  const event = component.getAllSubcomponents('vevent').find((entry) => !entry.hasProperty('recurrence-id'));
  if (!event) throw new Error('CalDAV resource does not contain a VEVENT master.');
  const start = event.getFirstPropertyValue('dtstart');
  const uid = event.getFirstPropertyValue('uid');
  if (!(start instanceof ICAL.Time) || typeof uid !== 'string' || !uid) throw new Error('CalDAV VEVENT is missing UID or DTSTART.');
  const startClock = toLocalClockFromIcal(start, event.getFirstProperty('dtstart'), component, timezone);
  if (!isCivilDate(startClock.date)) throw new Error('CalDAV VEVENT date is out of range.');

  let endTime: LocalTime | undefined;
  const end = event.getFirstPropertyValue('dtend');
  if (!start.isDate && end instanceof ICAL.Time) {
    const endClock = toLocalClockFromIcal(end, event.getFirstProperty('dtend'), component, timezone);
    if (endClock.date === startClock.date && endClock.time && startClock.time && endClock.time >= startClock.time) {
      endTime = endClock.time;
    }
  }
  return {
    component,
    event,
    start,
    uid,
    date: startClock.date,
    startTime: startClock.time,
    endTime,
    title: String(event.getFirstPropertyValue('summary') ?? '').trim().slice(0, 240) || '(无标题)',
    note: String(event.getFirstPropertyValue('description') ?? '').trim().slice(0, 4000),
  };
}

function semantic(body: string, timezone: string) {
  const parsed = parse(body, timezone);
  const fields = ['dtstart', 'dtend', 'duration', 'rrule', 'rdate', 'exdate', 'summary', 'description'];
  return JSON.stringify([parsed.uid, ...fields.map((field) =>
    parsed.event.getAllProperties(field).map((property) => property.getValues().map(String)),
  ), parsed.event.getAllSubcomponents('valarm').map((alarm) =>
    ['action', 'trigger', 'description'].map((key) => String(alarm.getFirstPropertyValue(key))))]);
}

function fingerprint(event: CalendarEvent | undefined) {
  return event
    ? JSON.stringify([event.date, event.startTime ?? '', event.endTime ?? '', event.title, event.note, event.rule ?? '', event.leadDays ?? []])
    : '';
}

function importedRecurrence(entry: ReturnType<typeof parse>) {
  const rule = entry.event.getFirstPropertyValue('rrule');
  if (!(rule instanceof ICAL.Recur) || rule.count || rule.until) return undefined;
  if (Object.keys(rule.parts).some((key) => !['BYMONTH', 'BYMONTHDAY', 'BYSETPOS'].includes(key))) return undefined;
  const month = Number(entry.date.slice(5, 7));
  const months = rule.getComponent('BYMONTH');
  const days = rule.getComponent('BYMONTHDAY');
  const positions = rule.getComponent('BYSETPOS');
  if (months.length && (months.length !== 1 || months[0] !== month || rule.freq !== 'YEARLY')) return undefined;
  const clamp = positions.length === 1 && positions[0] === -1 && days.length > 1 && days.every((day, i) => day === 28 + i);
  if (!clamp && (positions.length || days.length > 1 || (days.length === 1 && days[0] !== Number(entry.date.slice(-2))))) return undefined;
  const anchorDay = clamp ? Number(days.at(-1)) : Number(entry.date.slice(-2));
  if (rule.freq === 'MONTHLY' && [1, 3].includes(rule.interval)) {
    return { frequency: rule.interval === 3 ? 'quarterly' as const : 'monthly' as const, anchorDay };
  }
  if (rule.freq === 'YEARLY' && rule.interval === 1) return { frequency: 'yearly' as const, anchorDay };
  return undefined;
}

type Intent = JournalState['sync']['writes'][string];

function updateBody(link: CalendarLink, value: CalendarEvent, timezone: string) {
  const entry = parse(link.body!, timezone);
  const { event, start } = entry;
  const timingChanged = entry.date !== value.date || entry.startTime !== value.startTime || entry.endTime !== value.endTime;
  if (timingChanged) {
    if (value.startTime) {
      const startUtc = localDateTimeToUtc(value.date, value.startTime, timezone);
      const endUtc = value.endTime
        ? localDateTimeToUtc(value.date, value.endTime, timezone)
        : new Date(startUtc.getTime() + 60 * 60_000);
      event.removeAllProperties('dtstart');
      event.removeAllProperties('dtend');
      event.removeAllProperties('duration');
      event.addPropertyWithValue('dtstart', ICAL.Time.fromJSDate(startUtc, true));
      event.addPropertyWithValue('dtend', ICAL.Time.fromJSDate(endUtc, true));
    } else if (entry.date !== value.date || !start.isDate) {
      const dateOnly = ICAL.Time.fromDateString(value.date);
      event.removeAllProperties('dtstart');
      event.removeAllProperties('dtend');
      event.removeAllProperties('duration');
      event.addPropertyWithValue('dtstart', dateOnly);
    }
  }
  const sequence = Number(event.getFirstPropertyValue('sequence')) || 0;
  const previousParts = JSON.parse(link.fingerprint || '[]') as unknown[];
  const previousRule = previousParts.length >= 7 ? previousParts[5] : previousParts[3];
  const previousAlarms = previousParts.length >= 7 ? previousParts[6] : previousParts[4];
  if ((previousRule || '') !== (value.rule || '')) {
    event.removeAllProperties('rrule');
    if (value.rule) event.addPropertyWithValue('rrule', ICAL.Recur.fromString(value.rule));
  }
  if (JSON.stringify(previousAlarms ?? []) !== JSON.stringify(value.leadDays ?? [])) {
    const replacement = parse(renderCalendar([value], timezone), timezone).event;
    event.removeAllSubcomponents('valarm');
    for (const alarm of replacement.getAllSubcomponents('valarm')) event.addSubcomponent(alarm);
  }
  event.updatePropertyWithValue('summary', value.title);
  event.updatePropertyWithValue('description', value.note);
  event.updatePropertyWithValue('sequence', Math.max(sequence + 1, value.revision));
  event.updatePropertyWithValue('dtstamp', ICAL.Time.fromJSDate(new Date(value.updatedAt), true));
  return entry.component.toString() + '\r\n';
}

export interface CalDavSyncPolicy {
  direction: CalDavDirection;
  allowRemoteDelete: boolean;
  allowLocalDelete: boolean;
}

const DEFAULT_LEGACY_POLICY: CalDavSyncPolicy = {
  direction: 'two_way',
  allowRemoteDelete: true,
  allowLocalDelete: true,
};

export interface SyncResult {
  direction: CalDavDirection;
  pulled: number;
  pushed: number;
  conflicts: number;
  changes: string[];
  conflictItems: Array<{ id: string; kind: SyncConflict['kind']; localTitle: string; remoteTitle?: string }>;
}

const conflictKey = (url: string) => 'cf-' + createHash('sha256').update(url).digest('hex').slice(0, 14);

export class CalendarSync {
  private running?: Promise<SyncResult>;
  private readonly getPolicy: () => CalDavSyncPolicy;
  constructor(
    private readonly store: JournalStore,
    private readonly backend: CalendarSyncBackend,
    private readonly target: string,
    private readonly timezone: string,
    private readonly signal: AbortSignal,
    policy?: () => CalDavSyncPolicy,
  ) {
    this.getPolicy = policy ?? (() => DEFAULT_LEGACY_POLICY);
  }

  run(now: Date, override?: Partial<CalDavSyncPolicy>): Promise<SyncResult> {
    const resolved: CalDavSyncPolicy = { ...this.getPolicy(), ...override };
    this.running ??= this.sync(now, resolved).finally(() => { this.running = undefined; });
    return this.running;
  }

  private async sync(now: Date, policy: CalDavSyncPolicy): Promise<SyncResult> {
    this.signal.throwIfAborted();
    const today = localClock(now, this.timezone).date;
    const result: SyncResult = { direction: policy.direction, pulled: 0, pushed: 0, conflicts: 0, changes: [], conflictItems: [] };
    if (this.store.snapshot.sync.target !== this.target) {
      await this.store.transaction((draft) => {
        draft.sync = { target: this.target, ctag: '', links: {}, writes: {}, conflicts: {} };
        draft.hiddenRemote = [];
      });
    }

    const { links, writes, ctag } = this.store.snapshot.sync;

    if (policy.direction === 'push_only') {
      // Push-only mode NEVER pulls foreign phone events into the journal and NEVER deletes local records.
      // Only settle pending write ETags (when a prior PUT omitted an ETag) so our own owned links stay clean.
      if (Object.keys(writes).length > 0) {
        const changes = await this.backend.changes(
          '',
          new Map([...Object.keys(writes).map((url) => [url, ''] as const),
            ...Object.values(links)
              .filter((link) => link.owned && link.detached !== 'remote_deleted' && !writes[link.url])
              .map((link) => [link.url, link.etag] as const)]),
        );
        this.signal.throwIfAborted();
        await this.store.transaction((draft) => {
          for (const url of changes.removed) {
            delete draft.sync.writes[url];
            if (draft.sync.links[url]?.owned) delete draft.sync.links[url];
          }
          for (const resource of changes.resources) {
            const intent = draft.sync.writes[resource.url];
            if (!intent) continue;
            const remote = parse(resource.body, this.timezone);
            if (intent.body && remote.uid === intent.uid) {
              draft.sync.links[resource.url] = {
                ...draft.sync.links[resource.url],
                id: intent.id,
                uid: intent.uid,
                url: resource.url,
                etag: resource.etag,
                fingerprint: intent.fingerprint,
                owned: true,
                expanded: intent.expanded,
                date: intent.date,
              };
            }
            delete draft.sync.writes[resource.url];
          }
        });
      }
    } else {
      // pull_only or two_way: pull remote changes with deletion-safety lock
      const changes = await this.backend.changes(
        Object.keys(writes).length ? '' : ctag,
        new Map([...Object.keys(writes).map((url) => [url, ''] as const),
          ...Object.values(links)
            .filter((link) => link.detached !== 'remote_deleted' && !writes[link.url])
            .map((link) => [link.url, link.etag] as const)]),
      );
      this.signal.throwIfAborted();
      if (changes.resources.length || changes.removed.length || changes.ctag !== ctag) {
        await this.store.transaction((draft) => {
          const desired = new Map(calendarEvents(draft, today, true).map((event) => [event.uid, event]));
          for (const url of changes.removed) {
            const link = draft.sync.links[url];
            const intent = draft.sync.writes[url];
            delete draft.sync.writes[url];
            if (!link || intent?.body === null || link.detached === 'local_deleted') {
              delete draft.sync.links[url];
              continue;
            }
            const local = desired.get(link.uid) ?? (!link.owned ? [...desired.values()].find((event) => event.id === link.id) : undefined);
            if (!policy.allowLocalDelete) {
              // Safety lock: keep local journal record intact and detach link so two_way won't resurrect it on phone.
              draft.sync.links[url] = { ...link, etag: '', detached: 'remote_deleted' };
              delete draft.sync.conflicts[conflictKey(url)];
              continue;
            }
            if (local && fingerprint(local) !== link.fingerprint) {
              // Preserve local edit and surface conflict instead of silently overwriting or deleting.
              const cid = conflictKey(url);
              draft.sync.conflicts[cid] = {
                id: cid,
                url,
                etag: link.etag,
                recordId: link.id,
                recordType: draft.todos[link.id] ? 'todo' : 'moment',
                kind: 'remote_delete',
                detectedAt: now.toISOString(),
                local: { title: local.title, date: local.date, startTime: local.startTime, endTime: local.endTime, note: local.note },
              };
              result.conflicts++;
              continue;
            }
            delete draft.sync.links[url];
            delete draft.sync.conflicts[conflictKey(url)];
            if (link.expanded) {
              draft.hiddenRemote.push(link.uid);
            } else if (draft.moments[link.id]) {
              removeMoment(draft, link.id, false);
            } else {
              delete draft.todos[link.id];
            }
            result.pulled++;
            result.changes.push('删除 ' + (local?.title ?? link.uid) + (local ? ' ' + local.date : ''));
          }
          for (const resource of changes.resources) this.merge(draft, desired, resource, now, today, result);
          draft.sync.ctag = changes.ctag;
        });
      }
    }

    // Push phase: completely skipped in pull_only mode so phone calendar stays 100% read-only.
    if (policy.direction !== 'pull_only') {
      const conflictedUrls = new Set(Object.values(this.store.snapshot.sync.conflicts).map((c) => c.url));
      const conflictedRecordIds = new Set(Object.values(this.store.snapshot.sync.conflicts).map((c) => c.recordId));
      const desired = calendarEvents(this.store.snapshot, today, true);
      const byUid = new Map(desired.map((event) => [event.uid, event]));
      const linkedIds = new Set<string>();
      const linkedUids = new Set<string>();

      for (const link of Object.values(this.store.snapshot.sync.links)) {
        linkedUids.add(link.uid);
        if (!link.owned || link.detached === 'remote_deleted') linkedIds.add(link.id);
        if (link.detached === 'local_deleted') continue;
        // In push_only mode, never modify or delete events originally created on the phone.
        if (policy.direction === 'push_only' && !link.owned) continue;
        if (conflictedUrls.has(link.url)) continue;
        const value = byUid.get(link.uid) ?? (!link.owned ? desired.find((event) => event.id === link.id) : undefined);
        if (link.detached === 'remote_deleted') {
          if (!value) await this.store.transaction((draft) => { delete draft.sync.links[link.url]; });
          continue;
        }
        if (!value && link.expanded && link.date && link.date < today &&
          this.store.snapshot.moments[link.id] && !this.store.snapshot.moments[link.id].archived) continue;
        if (fingerprint(value) === link.fingerprint) continue;
        if (!value && !policy.allowRemoteDelete) {
          // Safety lock: never DELETE remote phone events; keep detached link so two_way won't re-import it.
          await this.store.transaction((draft) => {
            if (draft.sync.links[link.url]) draft.sync.links[link.url] = { ...draft.sync.links[link.url], detached: 'local_deleted' };
          });
          continue;
        }
        await this.push(link.url, value, link);
        result.pushed++;
      }
      for (const value of desired) {
        if (linkedUids.has(value.uid) || linkedIds.has(value.id) || conflictedRecordIds.has(value.id)) continue;
        const name = createHash('sha256').update(value.uid).digest('hex') + '.ics';
        await this.push(new URL(name, this.target).href, value);
        result.pushed++;
      }
    }

    const allConflicts = Object.values(this.store.snapshot.sync.conflicts);
    result.conflicts = allConflicts.length;
    result.conflictItems = allConflicts.map((c) => ({
      id: c.id,
      kind: c.kind,
      localTitle: c.local.title,
      remoteTitle: c.remote?.title,
    }));
    return result;
  }

  private merge(draft: JournalState, desired: Map<string, CalendarEvent>, resource: DavResource, now: Date, today: string, result: SyncResult) {
    const { url, body, etag } = resource;
    const remote = parse(body, this.timezone);
    const link = draft.sync.links[url];
    const intent = draft.sync.writes[url];
    delete draft.sync.writes[url];
    if (link?.detached === 'local_deleted') {
      draft.sync.links[url] = { ...link, etag };
      return;
    }
    if (link && link.uid === remote.uid && link.etag === etag) return;
    if (intent?.body && remote.uid === intent.uid && semantic(intent.body, this.timezone) === semantic(body, this.timezone)) {
      draft.sync.links[url] = {
        ...link,
        id: intent.id,
        uid: intent.uid,
        url,
        etag,
        fingerprint: intent.fingerprint,
        owned: link?.owned ?? true,
        expanded: intent.expanded,
        date: intent.date,
        body: link?.body ? body : undefined,
      };
      return;
    }
    const local = desired.get(remote.uid) ?? (link && !link.owned ? [...desired.values()].find((event) => event.id === link.id) : undefined);
    const id = link?.id ?? (intent?.uid === remote.uid ? intent.id : undefined) ?? local?.id ??
      'dav-' + createHash('sha256').update(url).digest('hex').slice(0, 32);
    const owned = link?.owned ?? Boolean(local || intent?.uid === remote.uid);
    const expanded = link?.expanded ?? local?.expanded ?? intent?.expanded;
    const date = remote.date;

    const localEdited = Boolean(link && local && fingerprint(local) !== link.fingerprint && !expanded);
    const localDeleted = Boolean((link && !local && !expanded) || (intent && intent.body === null));

    if (localEdited || localDeleted) {
      // Both sides changed: record explicit conflict instead of silently clobbering remote!
      const cid = conflictKey(url);
      draft.sync.conflicts[cid] = {
        id: cid,
        url,
        etag,
        recordId: id,
        recordType: draft.todos[id] ? 'todo' : 'moment',
        kind: 'edit',
        detectedAt: now.toISOString(),
        local: local
          ? { title: local.title, date: local.date, startTime: local.startTime, endTime: local.endTime, note: local.note }
          : { title: '(手账中已删除或归档)', date, note: '' },
        remote: {
          title: remote.title,
          date: remote.date,
          startTime: remote.startTime,
          endTime: remote.endTime,
          note: remote.note,
          uid: remote.uid,
          rawBody: body,
        },
      };
      result.conflicts++;
      return;
    }

    let baseline = '';
    if (expanded && draft.moments[id]) {
      // A phone edit to one expanded lunar occurrence becomes a detached event.
      const parent = draft.moments[id];
      draft.hiddenRemote.push(remote.uid);
      const detachedId = 'dav-' + createHash('sha256').update(url).digest('hex').slice(0, 32);
      draft.moments[detachedId] = {
        ...parent,
        id: detachedId,
        date,
        startTime: remote.startTime,
        endTime: remote.endTime,
        title: remote.title,
        note: remote.note,
        kind: 'event',
        lunar: undefined,
        frequency: undefined,
        anchorDay: Number(date.slice(-2)),
        updatedAt: now.toISOString(),
        revision: 0,
      };
      baseline = fingerprint(calendarEvents(draft, today, true).find((event) => event.id === detachedId));
      draft.sync.links[url] = { id: detachedId, uid: remote.uid, url, etag, fingerprint: baseline, owned: false, body };
    } else {
      const fields = { title: remote.title, note: remote.note, updatedAt: now.toISOString() };
      const todo = draft.todos[id];
      if (todo) {
        draft.todos[id] = { ...todo, ...fields, dueDate: date, revision: todo.revision + 1 };
      } else {
        const previous = draft.moments[id];
        const recurrence = importedRecurrence(remote);
        const next: Moment = {
          id,
          ...fields,
          date,
          startTime: remote.startTime,
          endTime: remote.endTime,
          kind: owned && previous ? previous.kind : recurrence ? 'recurring' : 'event',
          archived: previous?.archived ?? false,
          pinned: previous?.pinned ?? false,
          tag: previous?.tag ?? '',
          leadDays: previous?.leadDays ?? [],
          anchorDay: recurrence?.anchorDay ?? (previous?.date === date ? previous.anchorDay : Number(date.slice(-2))),
          frequency: previous?.lunar ? previous.frequency : recurrence?.frequency ?? (owned ? previous?.frequency : undefined),
          lunar: previous?.lunar ? lunarAnchor(date) : undefined,
          revision: (previous?.revision ?? -1) + 1,
        };
        draft.moments[id] = next;
      }
      baseline = fingerprint(calendarEvents(draft, today, true).find((event) => event.uid === remote.uid || event.id === id));
    }
    draft.sync.links[url] ??= { id, uid: remote.uid, url, etag, fingerprint: baseline, owned, expanded, date, body };
    if (draft.sync.links[url].id === id) {
      draft.sync.links[url] = { id, uid: remote.uid, url, etag, fingerprint: baseline, owned, expanded, date, body };
    }
    delete draft.sync.conflicts[conflictKey(url)];
    result.pulled++;
    result.changes.push((link ? '更新 ' : '新增 ') + remote.title + ' ' + date);
  }

  private async push(url: string, value?: CalendarEvent, link?: CalendarLink) {
    this.signal.throwIfAborted();
    const uid = link?.uid ?? value!.uid;
    const body = value
      ? (link?.body ? updateBody(link, value, this.timezone) : renderCalendar([{ ...value, uid }], this.timezone))
      : null;
    const intent: Intent = {
      id: value?.id ?? link!.id,
      uid,
      body,
      fingerprint: fingerprint(value),
      expanded: value?.expanded,
      date: value?.date,
    };
    await this.store.transaction((draft) => { draft.sync.ctag = ''; draft.sync.writes[url] = intent; });
    if (body === null) await this.backend.delete(url, link!.etag);
    else {
      const etag = await this.backend.put(url, body, link?.etag);
      if (!etag) return;
      await this.store.transaction((draft) => {
        draft.sync.links[url] = {
          id: intent.id,
          uid,
          url,
          etag,
          fingerprint: intent.fingerprint,
          owned: link?.owned ?? true,
          expanded: intent.expanded,
          date: intent.date,
          body: link?.body ? body : undefined,
        };
        delete draft.sync.writes[url];
      });
      return;
    }
    await this.store.transaction((draft) => {
      delete draft.sync.writes[url];
      delete draft.sync.links[url];
    });
  }
}

export function applyConflictResolution(
  draft: JournalState,
  conflictId: string,
  choice: 'keep_local' | 'keep_remote' | 'keep_both',
  now: Date,
  today: string,
): SyncConflict {
  const conflict = draft.sync.conflicts[conflictId];
  if (!conflict) throw new JournalError('Sync conflict not found.', 404);
  const link = draft.sync.links[conflict.url];

  if (choice === 'keep_local') {
    if (conflict.kind === 'remote_delete') {
      delete draft.sync.links[conflict.url];
    } else if (link) {
      draft.sync.links[conflict.url] = {
        ...link,
        etag: conflict.etag,
        body: conflict.remote?.rawBody ?? link.body,
        fingerprint: '__force_local_push__',
      };
    }
  } else if (choice === 'keep_remote') {
    if (conflict.kind === 'remote_delete') {
      if (draft.moments[conflict.recordId]) removeMoment(draft, conflict.recordId, false);
      else delete draft.todos[conflict.recordId];
      delete draft.sync.links[conflict.url];
    } else if (conflict.remote) {
      const r = conflict.remote;
      const nowIso = now.toISOString();
      if (conflict.recordType === 'todo' && draft.todos[conflict.recordId]) {
        const todo = draft.todos[conflict.recordId];
        draft.todos[conflict.recordId] = {
          ...todo, title: r.title, note: r.note, dueDate: r.date, updatedAt: nowIso, revision: todo.revision + 1,
        };
      } else {
        const prev = draft.moments[conflict.recordId];
        draft.moments[conflict.recordId] = {
          id: conflict.recordId,
          kind: prev?.kind ?? 'event',
          title: r.title,
          note: r.note,
          date: r.date,
          startTime: r.startTime,
          endTime: r.endTime,
          frequency: prev?.frequency,
          lunar: prev?.lunar,
          anchorDay: Number(r.date.slice(-2)),
          leadDays: prev?.leadDays ?? [],
          pinned: prev?.pinned ?? false,
          tag: prev?.tag ?? '',
          archived: false,
          updatedAt: nowIso,
          revision: (prev?.revision ?? -1) + 1,
        };
      }
      const baseline = fingerprint(calendarEvents(draft, today, true).find((e) => e.id === conflict.recordId));
      draft.sync.links[conflict.url] = {
        id: conflict.recordId,
        uid: r.uid,
        url: conflict.url,
        etag: conflict.etag,
        fingerprint: baseline,
        owned: link?.owned ?? false,
        body: r.rawBody,
      };
    }
  } else if (choice === 'keep_both') {
    if (conflict.kind === 'remote_delete') {
      delete draft.sync.links[conflict.url];
    } else if (conflict.remote) {
      const r = conflict.remote;
      const copyId = 'dav-copy-' + randomUUID().slice(0, 12);
      const nowIso = now.toISOString();
      draft.moments[copyId] = {
        id: copyId,
        kind: 'event',
        title: r.title,
        note: r.note,
        date: r.date,
        startTime: r.startTime,
        endTime: r.endTime,
        anchorDay: Number(r.date.slice(-2)),
        leadDays: [],
        pinned: false,
        tag: '同步副本',
        archived: false,
        updatedAt: nowIso,
        revision: 0,
      };
      const baseline = fingerprint(calendarEvents(draft, today, true).find((e) => e.id === copyId));
      draft.sync.links[conflict.url] = {
        id: copyId,
        uid: r.uid,
        url: conflict.url,
        etag: conflict.etag,
        fingerprint: baseline,
        owned: false,
        body: r.rawBody,
      };
    }
  }

  delete draft.sync.conflicts[conflictId];
  draft.sync.ctag = '';
  return conflict;
}
