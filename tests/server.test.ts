import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { KEEPSAKE_JOURNAL } from '../src/definition.ts';
import { journalHandler } from '../src/server.ts';
import { KeepsakeJournalWorld } from '../src/world.ts';
import { FakeHost } from './helpers/fake-host.ts';

let directory: string;
let world: KeepsakeJournalWorld;
let handler: ReturnType<typeof journalHandler>;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'kj-server-'));
  const ctx = fakeWorldContext(KEEPSAKE_JOURNAL, { scratchDir: directory });
  ctx.cfg.port = 0;
  ctx.cfg.holidays.enabled = false;
  world = new KeepsakeJournalWorld(ctx, { now: () => new Date('2024-02-01T00:00:00Z') });
  await world.start(new FakeHost());
  handler = journalHandler({
    store: world.store, today: () => '2024-02-01',
    read: () => ({ todos: Object.values(world.store.snapshot.todos) }),
    mutate: (action, args) => world.execute(action, args, 'panel'),
    assets: { script: '/* journal */', style: 'body{}' },
  });
});
afterEach(async () => {
  await world.stop();
  await rm(directory, { recursive: true, force: true });
});

async function dispatch(path: string, method = 'GET', headers: Record<string, string> = {}, body?: unknown) {
  const request = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), {
    url: path, method, headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
  });
  let status = 0;
  let content = '';
  const responseHeaders: Record<string, unknown> = {};
  const response = {
    setHeader(key: string, value: string) { responseHeaders[key.toLowerCase()] = value; },
    writeHead(code: number, headers: Record<string, string>) {
      status = code;
      for (const [key, value] of Object.entries(headers)) responseHeaders[key.toLowerCase()] = value;
    },
    end(text: string) { content = text; },
  };
  await handler(request as unknown as IncomingMessage, response as unknown as ServerResponse);
  return { status, content, headers: responseHeaders };
}

it('checks every entry point and replaces token query with an HttpOnly cookie', async () => {
  for (const path of ['/', '/api/journal', '/calendar.ics']) expect((await dispatch(path)).status).toBe(401);
  const response = await dispatch('/?token=' + world.store.token);
  expect(response.status).toBe(303);
  expect(response.headers.location).toBe('/');
  expect(response.headers['set-cookie']).toEqual(expect.stringContaining('HttpOnly; SameSite=Strict'));
  const cookie = String(response.headers['set-cookie']).split(';')[0];
  expect((await dispatch('/', 'GET', { cookie })).content).toContain('拾光手账');
  await world.store.resetToken();
  expect((await dispatch('/', 'GET', { cookie })).status).toBe(401);
});

it('routes card and todo CRUD, checkbox actions and authenticated calendar downloads', async () => {
  const auth = { authorization: 'Bearer ' + world.store.token };
  const create = await dispatch('/api/moments', 'POST', auth, { title: 'Trip', kind: 'countdown', date: '2024-02-05' });
  expect(create.status).toBe(201);
  const { id } = JSON.parse(create.content).record;
  const createdTodo = await dispatch('/api/todos', 'POST', auth, { title: 'Tickets', linkedMomentId: id });
  const todo = JSON.parse(createdTodo.content).record;
  expect((await dispatch('/api/todos/' + todo.id + '/toggle', 'POST', auth, { done: true })).content).toContain('"done":true');
  expect((await dispatch('/api/moments/' + id, 'PATCH', auth, { title: 'Holiday' })).status).toBe(200);
  expect((await dispatch('/api/journal', 'GET', auth)).content).toContain('Tickets');
  const feed = await dispatch('/calendar.ics?download=1&token=' + world.store.token);
  expect(feed.headers['content-type']).toBe('text/calendar; charset=utf-8');
  expect(feed.headers['content-disposition']).toContain('attachment');
  expect(feed.content).toContain('SUMMARY:Holiday\r\n');
  expect((await dispatch('/api/moments/' + id, 'DELETE', auth, {})).status).toBe(200);
  expect(world.store.snapshot.todos[todo.id].linkedMomentId).toBeUndefined();
  expect((await dispatch('/api/todos/' + todo.id, 'PATCH', auth, { title: 'Updated' })).status).toBe(200);
  expect((await dispatch('/api/todos/' + todo.id, 'DELETE', auth, {})).status).toBe(200);
});
