import ICAL from 'ical.js';
import { expect, it } from 'vitest';
import { calendarEvents, escapeText, renderCalendar } from '../src/ics.ts';
import { emptyState } from '../src/model.ts';
import { saveMoment, saveTodo } from '../src/store.ts';

it('escapes text, folds UTF-8 lines and emits CRLF, DATE, stable UID, sequence and alarms', () => {
  const state = emptyState();
  const now = new Date('2024-01-01T12:00:34.456Z');
  const card = saveMoment({ kind: 'countdown', date: '2024-01-02', title: '标题'.repeat(25), note: 'A, B; C\\D\nE', leadDays: [1, 0] }, now);
  state.moments[card.id] = card;
  const todo = saveTodo({ title: 'Task', dueDate: '2024-01-03' }, state, now);
  state.todos[todo.id] = todo;
  const first = renderCalendar(calendarEvents(state, '2024-01-01', false));
  expect(first.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
  expect(first.split('\r\n').every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
  expect(first).toContain('DESCRIPTION:' + escapeText('A, B; C\\D\nE'));
  expect(first).toContain('A\\, B\\; C\\\\D\\nE');
  expect(first).toContain('DTSTART;VALUE=DATE:20240102\r\n');
  expect(first).toContain('DTSTAMP:20240101T120034Z\r\n');
  expect(first).toContain('TRIGGER:-P1D\r\n');
  expect(first).toContain('TRIGGER:PT0S\r\n');
  expect(first).toContain('SEQUENCE:0');
  state.moments[card.id] = saveMoment({ title: 'Changed' }, now, card);
  const second = renderCalendar(calendarEvents(state, '2024-01-01', false));
  expect(second).toContain('UID:kj-m-' + card.id + '@keepsake-journal');
  expect(second).toContain('SEQUENCE:1');
  expect(new ICAL.Component(ICAL.parse(first)).getAllSubcomponents('vevent')).toHaveLength(2);
});

it('represents Gregorian clamping as an RRULE and lunar recurrence as concrete dates', () => {
  const state = emptyState();
  const now = new Date('2024-01-01T00:00:00Z');
  for (const frequency of ['quarterly', 'lunar-monthly']) {
    const card = saveMoment({ kind: 'recurring', title: frequency, date: '2024-01-31', frequency }, now);
    state.moments[card.id] = card;
  }
  const feed = renderCalendar(calendarEvents(state, '2024-01-01', false));
  expect(feed).toContain('RRULE:FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=28,29,30,31;BYSETPOS=-1');
  expect(feed).toContain('RDATE;VALUE=DATE:');
  const events = calendarEvents(state, '2024-01-01', true);
  expect(events.filter((event) => event.expanded).length).toBeGreaterThan(20);
  expect(new Set(events.map((event) => event.uid)).size).toBe(events.length);
});
