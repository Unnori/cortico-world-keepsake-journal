import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { emptyState } from '../src/model.ts';
import { parseTodoMarkdown, syncParsedTodoFile, writeBackTodoCheck } from '../src/todo-file.ts';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'mt-todo-md-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

it('parses headings, plain bullets, checkboxes, bold leads, and explicit dates without turning sectionDate into dueDate', () => {
  const sample = [
    '# 待办',
    '',
    '## 2026-11-22',
    '- **2026-12-02 10:05 专业英语考试**：3号教学楼 3-510',
    '- 普通的一条备忘录，没有到期日',
    '- [ ] (2026-11-28) 约一周后（2026-12-05 前后）核对账单',
    '- [x] 已经完成的任务',
  ].join('\r\n');

  const { eol, items } = parseTodoMarkdown(sample);
  expect(eol).toBe('\r\n');
  expect(items).toHaveLength(4);
  expect(items[0]).toMatchObject({
    section: '2026-11-22',
    sectionDate: '2026-11-22',
    title: '2026-12-02 10:05 专业英语考试',
    detail: '3号教学楼 3-510',
    explicitDueDate: '2026-12-02',
    fileChecked: false,
  });
  expect(items[1].explicitDueDate).toBeUndefined();
  expect(items[2].explicitDueDate).toBe('2026-12-05');
  expect(items[3].fileChecked).toBe(true);
});

it('writes - [x] and - [ ] in place while preserving CRLF, headings, and untouched lines', async () => {
  const file = join(dir, 'todo.md');
  const original = '\uFEFF# 待办\r\n\r\n## 2026-11-29\r\n- **买蛋糕**：草莓味\r\n- 保留原样的第二行\r\n';
  await writeFile(file, original, 'utf8');

  const draft = emptyState();
  const now = new Date('2026-11-29T08:00:00Z');
  syncParsedTodoFile(draft, file, parseTodoMarkdown(original).items, now);
  const cake = Object.values(draft.fileTodos).find((e) => e.title === '买蛋糕')!;

  const res1 = await writeBackTodoCheck(file, cake, true);
  expect(res1.written).toBe(true);
  const checkedDisk = await readFile(file, 'utf8');
  expect(checkedDisk).toBe('\uFEFF# 待办\r\n\r\n## 2026-11-29\r\n- [x] **买蛋糕**：草莓味\r\n- 保留原样的第二行\r\n');

  const res2 = await writeBackTodoCheck(file, cake, false);
  expect(res2.written).toBe(true);
  const uncheckedDisk = await readFile(file, 'utf8');
  expect(uncheckedDisk).toBe('\uFEFF# 待办\r\n\r\n## 2026-11-29\r\n- [ ] **买蛋糕**：草莓味\r\n- 保留原样的第二行\r\n');
});

it('merges indented detail sub-bullets into parent todo, preserves HH:mm colons, and promotes real subjects after date-only bold leads', () => {
  const sample = [
    '## 2026-12-01',
    '- **《专业英语》考试**',
    '  - 2026-12-02（第14周周三）10:05–11:40 · 考场 3-510',
    '  - 记得带2B铅笔与学生证',
    '- **2026-12-02 12:00（已设闹钟）**：抢火车票',
    '- 2026-12-02 12:00 去快递驿站取件',
  ].join('\n');

  const { items } = parseTodoMarkdown(sample);
  expect(items).toHaveLength(3);

  // 1. Indented sub-bullets attach to parent detail & inherit explicitDueDate instead of spawning orphan rows
  expect(items[0]).toMatchObject({
    title: '《专业英语》考试',
    explicitDueDate: '2026-12-02',
  });
  expect(items[0].detail).toContain('10:05–11:40 · 考场 3-510');
  expect(items[0].detail).toContain('记得带2B铅笔与学生证');

  // 2. Date/time-only bold lead promotes real task subject to title and preserves time info in detail
  expect(items[1]).toMatchObject({
    title: '抢火车票',
    detail: '2026-12-02 12:00（已设闹钟）',
    explicitDueDate: '2026-12-02',
  });

  // 3. Plain line with HH:mm must NOT split at the ':' inside 12:00
  expect(items[2]).toMatchObject({
    title: '2026-12-02 12:00 去快递驿站取件',
    detail: '',
    explicitDueDate: '2026-12-02',
  });
});
