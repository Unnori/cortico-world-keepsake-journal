import { expect, it } from 'vitest';
import { saveMoment } from '../src/store.ts';
import { isBirthdayMoment, resolveDayMarks, resolveMomentMarkKind } from '../src/ui/calendar-marks.ts';
import { PHOSPHOR_DUOTONE } from '../src/ui/phosphor-data.ts';

it('deduplicates calendar marks strictly by category rather than event instance count', () => {
  const marks = resolveDayMarks({
    moments: [],
    classes: [
      { title: '机械设计基础(A)' },
      { title: '太阳能利用原理与技术' },
      { title: '热工实验' },
    ],
    todos: [
      { title: '交机械设计作业', done: false },
      { title: '复习热力学', done: true },
    ],
    fileTodos: [
      { title: '打印实验报告', done: false },
    ],
  });

  // 3 classes -> 1 course mark; 2 journal todos + 1 file todo -> 1 todo mark
  expect(marks.map((m) => m.kind)).toEqual(['course', 'todo']);
  expect(marks[0].count).toBe(3);
  expect(marks[0].tooltip).toContain('3 节');
  expect(marks[1].count).toBe(3);
});

it('recognizes birthdays and shows both birthday and course stamps cleanly together', () => {
  expect(isBirthdayMoment({ title: '好友生日', tag: '' })).toBe(true);
  expect(isBirthdayMoment({ title: '特别的一天', tag: 'birthday' })).toBe(true);
  expect(isBirthdayMoment({ title: '恋爱纪念日', tag: '纪念日' })).toBe(false);

  const marks = resolveDayMarks({
    moments: [
      { card: { kind: 'recurring', title: '好友生日', tag: '' } },
    ],
    classes: [
      { title: '高等数学' },
      { title: '大学物理' },
    ],
    todos: [],
    fileTodos: [],
  });

  expect(marks.map((m) => m.kind)).toEqual(['birthday', 'course']);
  expect(marks[0].tooltip).toContain('好友生日');
  expect(marks[1].tooltip).toContain('2 节');
});

it('orders all six distinct categories deterministically when a busy day combines them', () => {
  const marks = resolveDayMarks({
    moments: [
      { card: { kind: 'event', title: '社团聚餐', tag: '' } },
      { card: { kind: 'countdown', title: '期末考试', tag: '考试' } },
      { card: { kind: 'anniversary', title: '相伴纪念日', tag: '' } },
      { card: { kind: 'recurring', title: '妈妈生日', tag: '' } },
      { card: { kind: 'recurring', title: '每月复盘', tag: '' } },
    ],
    classes: [{ title: '传热学' }],
    todos: [{ title: '买生日蛋糕', done: false }],
    fileTodos: [],
  });

  expect(marks.map((m) => m.kind)).toEqual([
    'birthday',
    'anniversary',
    'countdown',
    'event',
    'course',
    'todo',
  ]);
});

it('supports optional user-side moment stickers without breaking deduplication and bundles all Phosphor paths locally', () => {
  expect(Object.keys(PHOSPHOR_DUOTONE).length).toBeGreaterThanOrEqual(34);

  const saved = saveMoment({
    kind: 'countdown',
    title: '大学物理考试',
    date: '2026-12-16',
    icon: 'exam',
    tag: '考试',
  }, new Date('2026-12-03T06:00:00Z'));
  expect(saved.icon).toBe('exam');
  expect(resolveMomentMarkKind(saved)).toBe('exam');

  // Clearing sticker falls back cleanly to category default
  const cleared = saveMoment({ icon: null }, new Date('2026-12-03T06:05:00Z'), saved);
  expect(cleared.icon).toBeUndefined();
  expect(resolveMomentMarkKind(cleared)).toBe('countdown');

  // Two exams on the same day collapse into ONE exam mark alongside ONE course mark
  const marks = resolveDayMarks({
    moments: [
      { card: { kind: 'countdown', title: '大学物理考试', icon: 'exam' } },
      { card: { kind: 'countdown', title: '高等数学考试', icon: 'exam' } },
    ],
    classes: [{ title: '机械设计' }, { title: '工程热力学' }],
    todos: [],
    fileTodos: [],
  });
  expect(marks.map((m) => m.kind)).toEqual(['exam', 'course']);
  expect(marks[0].count).toBe(2);
  expect(marks[1].count).toBe(2);
});
