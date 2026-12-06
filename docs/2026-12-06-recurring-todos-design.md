# 周期性待办（Recurring Todos）设计文档

> 目标扩展：`cortico-world-keepsake-journal`  
> 状态：已实现并通过 Level 1 / Level 2 校验  
> 基线：Cortico World v6 · 8 工具定额 · `store.json` v3 向后兼容

---

## 1. 背景与目标（Intent & Why）

拾光手账目前已覆盖时光卡片循环（公历/农历）与课表按周循环，但手账待办（`Todo`）仅支持一次性完成。日常高频事务（每周交作业、每 3 天换水、双周实验、每月账单）在勾选完成后即终止，无法自动推进下一周期。

本设计采用**方案 A（原地顺延到期日 + 历史留痕）**，为手账自有待办补齐完整的周期循环能力：

### Goals
- **单条稳定 ID 原地顺延**：周期性待办完成当前周期后，保持原 `id` 不变，原地推进 `dueDate` 到下一周期，并保持 `done: false`，天然兼容课程挂载、卡片挂载与 CalDAV 单 UID 同步。
- **双基准 + 自定义间隔一步到位**：支持 `daily` / `weekly` / `monthly`、自定义正整数间隔（如 `3d` / `2w` / `3m`）以及双顺延基准：
  - `due`（默认）：按原到期日顺延（每周二交作业，周三补完后下期仍为下周二）；
  - `completed`：按实际完成日顺延（每 3 天换水，今日换完则从今日 +3 天）。
- **可逆留痕闭环**：每次完成写入有界 `history`（最多保留最近 60 条）与客观累计次数 `completedCount`；误勾可通过 `reopen` / 撤回弹出最近留痕并还原上期 `dueDate`。
- **零界面膨胀与预算合规**：维持 **8 工具**、`Tools ≤ 2,200` est. tokens、`ENV_PROMPT ≤ 350` est. tokens；前端不加新 Tab，在待办弹窗内使用与卡片弹窗一致的可展开折区（`<details>`）渐进披露重复设置。

### Non-Goals & Anti-Goals
- **不做“连续打卡 / 断签惩罚 / 连胜徽章”**：仅记录客观完成留痕与累计次数，不制造打卡焦虑，遵守 Cortico 主动性与自由性优先原则。
- **不侵入外部 `todo.md`**：外部文件条目（`FileTodoEntry`）保持原样，不强加周期字段或自动改写原 Markdown。
- **不引入复杂日历 `RRULE` 双向同步**：CalDAV 与 `/calendar.ics` 继续按当前 `dueDate` 同步单条 `VEVENT`，避免跨端修改单次实例的冲突风暴。
- **反目标**：勾选周期待办后毫无反馈导致用户以为“没点上”；超期多周补完后还要连续追点多次；月末（如 31 日）跨 2 月后永久漂移成 28 日；误勾无法回退。

---

## 2. 方案对比与决策（Approaches）

| 方案 | 机制 | 权衡与结论 |
| :--- | :--- | :--- |
| **方案 A（已选定）** | 原地推进 `dueDate` + 当前完成写入 `history[]` 与 `completedCount` | **选中**。单条稳定 `id` 完美复用 `linkedCourseId`、`linkedMomentId` 和 CalDAV `kj-t-<id>`；避免列表与数据库被重复待办刷屏；搭配 `history` 栈顶 `cycleDue` 可精确撤回。 |
| 方案 B（未选） | 当前条置 `done: true`，同时复制新建一条下周期待办 | 长期会生成大量重复 ID 记录，破坏 `linkedCourseId`/CalDAV UID 稳定性，AI 查表与用户翻找成本高。 |

---

## 3. 数据模型（`src/model.ts`）

全部新增字段为可选字段，`store.json` 保持 `version: 3`，老数据零迁移、向后兼容：

```ts
export const todoRepeatUnits = ['daily', 'weekly', 'monthly'] as const;
export const todoRepeatAnchors = ['due', 'completed'] as const;
export type TodoRepeatUnit = typeof todoRepeatUnits[number];
export type TodoRepeatAnchor = typeof todoRepeatAnchors[number];

export interface TodoRepeat {
  unit: TodoRepeatUnit;
  /** Positive integer interval, default 1 (daily 1..365, weekly 1..52, monthly 1..24). */
  interval: number;
  /** 'due' advances from scheduled dueDate; 'completed' advances from completion local date. */
  anchor: TodoRepeatAnchor;
  /** Preserved day-of-month (1..31) for monthly rules so Jan 31 -> Feb 28 -> Mar 31 never drifts. */
  anchorDay?: number;
}

export interface TodoCompletionEntry {
  at: string;             // ISO timestamp
  cycleDue?: CivilDate;   // Original dueDate before advancing (used for rollback & trace display)
  note?: string;          // Optional completion note for that cycle
}

export interface Todo extends RecordBase {
  priority: Priority;
  dueDate?: CivilDate;
  done: boolean;
  doneAt?: string;
  linkedMomentId?: string;
  linkedCourseId?: string;
  repeat?: TodoRepeat;
  completedCount?: number;
  history?: TodoCompletionEntry[]; // Capped at latest 60 entries
}
```

---

## 4. 顺延、回退与边界规则（`src/date-calc.ts`、`src/store.ts`、`src/world.ts`）

### 4.1 周期简写解析
支持标准简写与结构化对象（前后端共用解析器）：
- `'daily'` / `'1d'` → `{ unit: 'daily', interval: 1 }`
- `'weekly'` / `'1w'` → `{ unit: 'weekly', interval: 1 }`
- `'monthly'` / `'1m'` → `{ unit: 'monthly', interval: 1 }`
- `'<N>d'`（`1..365`）、`'<N>w'`（`1..52`）、`'<N>m'`（`1..24`）→ 对应自定义间隔
- `null` / `''` → 清除重复规则，退回普通一次性待办（保留已有 `completedCount` 与 `history` 留痕不丢失）。

### 4.2 下期到期日推进算法（`advanceTodoDueDate`）
1. 创建或开启重复时，若未填 `dueDate`，默认以部署当地日期 `today` 作为首期 `dueDate`。
2. `monthly` 记录 `anchorDay = dueDate` 的日号（`1..31`），推月使用现有 `clampDate(year, month, anchorDay)` 防月末漂移。
3. 执行完成时：
   - **`anchor === 'completed'`**：从 `today` 推进 1 个周期。
   - **`anchor === 'due'`（默认）**：从 `currentDue ?? today` 至少推进 1 个周期；若原到期日已超期多期导致推进 1 次仍 `<= today`，继续按步长顺延至首个严格 `> today` 的同锚点周期日（按时/提前完成推 1 期；晚一两天补完仍落回原定周几/月日；停更数周补完不连环弹）。
4. 更新记录：
   - `history` 追加 `{ at: now.toISOString(), cycleDue: previous.dueDate, note }`（超出 60 条裁掉最早项）；
   - `completedCount = (previous.completedCount ?? 0) + 1`；
   - `done = false`、`doneAt = now.toISOString()`、`dueDate = nextDueDate`。

### 4.3 撤销 / 重开（`reopen` / `todo_toggle(done: false)`）
- 若周期待办 `history` 非空：弹出栈顶 `last`，将 `dueDate` 还原为 `last.cycleDue`（若存在），`completedCount = Math.max(0, count - 1)`，`doneAt` 回退为新的栈顶 `at`（或清空）。
- 若 `history` 为空：返回清晰错误提示「该周期待办尚无本次完成记录可撤销」，不做静默空操作。

### 4.4 与列表、卡片进度、事件通知和同步的联动
- **`listTodos` 与「已完成」视图**：
  - `done === false`：返回普通未完成待办 + 全部周期待办（展示下期 `dueDate`）。
  - `done === true`：返回普通已完成待办 + 存在完成留痕（`completedCount > 0`）的周期待办（按最近 `doneAt` 倒序，标记 `repeat` 与 `completedCount`）。
  - `done === undefined`：每条待办仅返回一次，不重复。
- **时光卡片进度（`momentViews`）**：挂载在卡片上的周期待办若 `completedCount > 0` 且当前周期已完成（`dueDate > today`），计为当前已达成；到达下期到期日（`dueDate <= today`）时恢复待完成。
- **面板事件（`queuePanel`）**：人工在面板勾选周期待办时，事件文案明确包含新到期日（如 `完成 高数作业（已顺延至 2026-12-13）`），撤销时为 `撤销完成 高数作业（恢复至 2026-12-06）`。
- **HTTP / Mobile 路由**：复用现有 `POST /api/todos/:id/toggle`（`done: true` 推进下期、`done: false` 撤销最近一次完成）与 `PATCH /api/todos/:id`，无需新增移动端接口。

---

## 5. 工具契约与回执（`src/tools.ts`、`src/receipt.ts`）

维持 **8 工具定额**，仅在 `kj_todo_write` 增补 2 个可选字段（预计新增约 48 tokens，总计约 `2,120 / 2,200` tokens）：
- `repeat`: `{ type: ['string', 'null'], description: 'daily/weekly/monthly或3d/2w，null清空' }`
- `repeatAnchor`: `{ type: 'string', enum: ['due', 'completed'], description: '默认due' }`

回执语义零歧义：
- 周期待办完成回执：`{ id, title, done: false, repeat: "weekly", completedDate: "2026-12-06", nextDueDate: "2026-12-13", completedCount: 5 }`
- 周期待办撤销回执：`{ id, title, done: false, repeat: "weekly", dueDate: "2026-12-06", completedCount: 4, rolledBack: true }`
- `kj_todo_list` 回执：仅在存在 `repeat` / `completedCount` 时附带紧凑简写（如 `repeat: "2w"`、`repeatAnchor: "completed"` 仅非默认时输出），普通一次性待办零额外字节。

---

## 6. WebUI 交互设计（零视觉膨胀）

- **待办弹窗（`src/ui/modals.ts`）**：
  - 仅针对手账待办显示可展开的 `<details class="mtj-more-box">` 折区，摘要行动态显示当前状态（如 `重复周期 · 不重复` / `重复周期 · 每 2 周（按到期日）`）；编辑已有周期待办时默认展开，新建默认收起。
  - 展开后包含 3 个紧凑控件：重复单位（不重复 / 每天 / 每周 / 每月）、间隔数字（`1–90`，选不重复时隐藏）、顺延基准（按原到期日顺延 / 按完成日顺延，选不重复时隐藏）。
  - 启用重复周期时自动隐藏「已完成」静态复选框，避免修改规则时误触发推进周期。
- **待办行 & 日历当日面板（`src/ui/app.ts`）**：
  - 到期日旁仅增一枚柔和循环小标（复用现有 `ribbon` Phosphor 图标 + 短标签如 `每周` / `每3天`，有完成记录时附 `×5`）。
  - 勾选周期待办后 Toast 明确提示 `已完成本次，已顺延至 YYYY-MM-DD`。
  - 「已完成」筛选栏同时展示有完成留痕的周期待办（左侧显示已完成态图标、正文显示最近完成日期、累计次数与下次到期日），右侧提供轻量 `restore`（撤销本次完成）图标按钮，避免在已完成栏里误点再次推进周期。
- **双语国际化（`src/locales/zh.json`、`src/locales/en.json`）**：全部文案走词典键，源码零硬编码中文。

---

## 7. 验证计划

1. **单元测试**：覆盖简写解析、月末防漂移（1/31 → 2/28 → 3/31）、按时/提前/小幅延迟/多期超期顺延、`due` vs `completed` 双基准、`reopen` 栈顶回滚与空栈拦截、`ids` 批量完成混合一次性与周期待办、`kj_todo_list(done=true/false)` 与 `momentViews` 进度、`Tools(8) ≤ 2200` Token 预算与双语键一致性。
2. **Level 1 & Level 2 门禁**：`pnpm describe:extension` → `pnpm run verify` → `audit-unnori-dev.mjs` → `pnpm check:extension` 全绿。

---

## 8. 默认决策标注（Calls Made）

- `history` 保留上限设为最近 **60 条**，超出滚动裁剪，同时 `completedCount` 保持总累计值不丢失。
- 清除 `repeat`（设为 `null`）转为普通待办时保留历史 `completedCount` / `history`，不销毁过往留痕。
- 勾选完成在移动端与 WebUI 复用 `todo_toggle(done: true/false)`，与 Bot 端 `complete`/`reopen` 保持单一真相源。
