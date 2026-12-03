# 拾光手账（`cortico-world-keepsake-journal` v0.2）重构设计文档

> 目标扩展目录：`cortico-world-keepsake-journal`  
> 目标宿主基线：`Cortico 0.2.19` / `Coopanion 0.2.19`（World 契约 v6，WebUI 协议 v1；最终确认 World ID 为 `keepsake-journal`，工具前缀 `kj_`）

---

## 1. 背景与目标（Intent & Why）

当前扩展虽然实现了基础时间轴与 CalDAV，但存在三类致命问题：
1. **伴侣侧环境提示词注入完全失效**：`src/ENV_PROMPT.md` 与 `src/world.ts` 使用了带连字符 `-` 的变量名（`{{moments-todo.*}}`），被 Cortico `src/core/template.ts` 的正则 `/\{\{\s*([\w.]+)\s*(?:\|([^}]*))?\}\}/g` 全部漏匹配，原样泄露进伴侣上下文；且 `envPromptVars()` 跨午夜未兜底刷新日期。
2. **界面割裂且冰冷**：Cortico 内置 WebUI 页签只有二维码和 CalDAV 密码表，无法直接查看或操作手账；独立手机网页采用冷青灰表单风格，缺少月历总览、节假日/调休信息与浪漫可爱质感，编辑弹窗一次堆出十几个碎字段。
3. **待办生态断层与双向同步隐患**：伴侣日常在 `workspace/todo.md` 里维护自由格式待办（按 `## YYYY-MM-DD` 分节、以普通 `- ` 项为主），手账无法承接并保留完成留痕；现有 `src/sync/caldav.ts` 双端冲突会静默以本地覆盖手机、导入的普通日程全被误标成倒计时且丢失时分、重定向与批读容错偏脆。

本次重构的目标是将其改造为**好看、浪漫可爱、质感精致又真正实用的双人手账与待办本**，同时严守 Cortico 0.2.19 的 World 边界、修通状态注入、打通日历节假日与 `todo.md` 留痕联动，并把双向日历同步补稳。

### 1.1 目标（Goals）
- **一屏双板块的浪漫手账体验**：打开插件直接进入「日历 · 拾光」与「待办 · 心愿」两大主板块，Cortico 内置 WebUI 页签与独立手机/局域网网页共用同一套界面，不依赖重型外部图片资产。
- **完整的中国与国际日历信息**：离线展示公历、农历、二十四节气、传统与常见国际节日；按年从公开数据源拉取中国法定节假日与调休（「休」/「班」）并本地缓存，断网不崩。
- **合规且无冲突的 `todo.md` 联动与留痕（已选方案一）**：通过用户显式配置的外部文件路径读取 `todo.md`（兼容普通 `- ` 条目与 `- [ ]`/`- [x]`），完成状态与历史留痕保存在 World 自有 `store.json`；默认只读监听并通过事件通知伴侣，另提供显式开启的「原地勾选回写（只标 `- [x]` 不删行）」开关；伴侣后续从 `todo.md` 删除条目时，手账自动将其归入「时光留痕」，绝不回写冲突。
- **可靠的真双向 CalDAV 同步 + 轻量 `.ics`**：修掉冲突静默覆盖（改为保留双端快照并在界面提供解决操作）、区分普通日程与倒计时并保留时刻、放宽合法服务商重定向与缺失项容错，同时保留零配置 `.ics` 订阅与下载。
- **干净的状态注入与工具契约**：修复占位符命名与跨午夜刷新，精简过碎的工具参数，换掉拗口的展示名。

### 1.2 非目标与反目标（Non-Goals & Anti-Goals）
- **非目标**：不做多用户云账号系统、不做公网穿透/TLS 终结（仅局域网或本机 HTTP）、不直接硬编码扫描或侵入 Persona `memoryDir`、不做外挂重型插画素材包。
- **反目标**（即便技术跑通也算失败）：
  - 页面依然像冷冰冰的表单/后台管理系统，或堆砌廉价闪烁特效导致可读性下降；
  - 状态注入里再次出现未渲染的 `{{...}}` 占位符；
  - `todo.md` 联动破坏伴侣原有的标题、排版、注释，或把她已删掉的行重新写回去；
  - CalDAV 双端同时编辑时静默丢掉手机上的修改。

---

## 2. 架构边界与约束（Constraints）

- **框架契约**：`package.json` 保持 `type: "module"`、`cortico.kind: "world"`、`cortico.api: 6`、`engines.node: ">=22"`。
- **升级兼容性**：保留包名 `cortico-world-moments-todo`、World `id: 'moments-todo'`、配置段 `worlds.moments-todo.*`、数据目录 `<dataDir>/moments-todo/`、事件前缀 `moments-todo.*`、工具前缀 `mt_`。仅更新对外展示名（中文 **「拾光手账」**，英文 **Keepsake Journal**），避免破坏现有部署配置与历史数据。
- **World–Memory 边界**：`World` 不硬编码访问 `memoryDir`；外部 `todo.md` 路径默认留空，由用户在配置或面板文件选择器里主动指定；默认不写入外部文件（只读 + 事件通知），即时回写 `- [x]` 必须由用户显式开启带警告标注的配置项 `todoFileWriteBack`。
- **WebUI 隔离**：Cortico WebUI 面板仅写入 `ctx.root`，所有定时器/监听随 `ctx.signal` / `ctx.interval` 释放，CSS 全部限定在 `.mtj-root` 作用域下，不污染宿主样式，不直接请求 `/api/*`。
- **安全与密钥**：CalDAV 密码继续走 `ctx.secret(CALDAV_PASSWORD)` / `ctx.storeSecret(...)`，绝不落盘到包目录或 `store.json`；局域网服务保持随机 32 字节 hex 令牌 + `HttpOnly; SameSite=Strict` Cookie + 严格 SHA-256 CSP；外部节假日与 CalDAV 请求仅允许 HTTPS（本机回环除外）。
- **验证要求**：必须通过包内 `build` / `typecheck` / `tsc -p tsconfig.web.json` / `vitest`，并在 Cortico 宿主仓库根目录运行 `pnpm describe:extension` 与 `pnpm check:extension`。

---

## 3. 备选方案与已定路线（Approaches）

针对核心难点「本地 `workspace/todo.md` 与手账待办如何联动」，评估了三条路径：
1. **方案一（用户已选定）**：手账自管结构化待办 + 用户显式挂载外部 `todo.md`（默认只读监听、完成记留痕并发事件通知伴侣；另提供显式开启的原地 `- [x]` 回写开关；原文件删行后转入「时光留痕」不冲突）。兼顾 Cortico 边界、伴侣 Git 工作区安全与实时勾选需求。
2. **方案二（未选）**：直接把 `todo.md` 作为唯一主数据源做全量双向读写。体感直接，但必然越界改写伴侣 Git 托管的 Memory，且并发写入风险高、不适合复用。
3. **方案三（未选）**：完全放弃 `todo.md` 联动，仅提供一次性导入。最纯净，但会打断伴侣当前维护 `todo.md` 的日常习惯。

---

## 4. 核心模块设计

### 4.1 数据模型与向后兼容迁移（`src/model.ts`、`src/store.ts`）

`store.json` 从 `version: 1` 平滑升级到 `version: 2`（加载 v1 时原地补全默认值，不丢弃任何已有卡片、待办、提醒游标与 CalDAV link）：

```ts
export const momentKinds = ['countdown', 'anniversary', 'recurring', 'event'] as const;
export const frequencies = ['monthly', 'quarterly', 'yearly', 'lunar-yearly', 'lunar-monthly'] as const;
export const priorities = ['high', 'normal', 'low'] as const;

export interface Moment extends RecordBase {
  kind: MomentKind;           // 新增 'event'，用于普通日程与从手机导入的日常约会
  date: CivilDate;            // YYYY-MM-DD（当地日期）
  startTime?: string;         // 可选 HH:mm（有具体时刻的日程保留时分）
  endTime?: string;           // 可选 HH:mm
  frequency?: Frequency;
  lunar?: LunarAnchor;        // 仅当启用农历纪念日或农历循环时存在
  anchorDay: number;          // 由 date 派生，自动处理月末/闰年回弹
  leadDays: number[];         // countdown 默认 [7,3,1,0]，其余默认 [0]
  pinned: boolean;            // 是否置顶到日历顶部纪念横幅
  tag: string;                // 可选短标签（如 纪念/约会/考试/旅行，最多 24 字）
  archived: boolean;
}

export interface Todo extends RecordBase {
  priority: Priority;
  dueDate?: CivilDate;
  done: boolean;
  doneAt?: string;
  linkedMomentId?: string;
}

/** 外部 todo.md 条目的本地叠加状态与永久留痕 */
export interface FileTodoEntry {
  id: string;                 // 稳定前缀 'md-' + 16位哈希
  sourcePath: string;         // 规范化后的源文件路径
  section: string;            // 所属 ## 标题（如 '2026-11-29'）
  sectionDate?: CivilDate;    // 从标题提取的日期（若有）
  title: string;              // 提取出的短标题（如去掉 **...** 后的主句）
  detail: string;             // 冒号后的补充说明
  rawText: string;            // 去掉列表前缀后的原始正文
  fingerprint: string;        // 规范化正文哈希，用于跨编辑匹配
  done: boolean;              // 手账侧或文件侧的完成态
  doneAt?: string;
  fileChecked: boolean;       // 文件中当前是否为 - [x]
  status: 'active' | 'removed_from_file';
  removedAt?: string;         // 从 todo.md 消失的时间（进入时光留痕）
  priority: Priority;         // 手账侧可附加优先级，默认 'normal'
  dueDate?: CivilDate;        // 手账侧可附加或从正文初识提取的日期
  linkedMomentId?: string;    // 可挂载到任意手账卡片
  updatedAt: string;
}

export interface SyncConflict {
  id: string;                 // 冲突唯一 ID
  url: string;
  etag: string;
  recordId: string;
  recordType: 'moment' | 'todo';
  detectedAt: string;
  localSummary: { title: string; date: CivilDate; startTime?: string; note: string };
  remoteSummary: { title: string; date: CivilDate; startTime?: string; note: string; rawBody: string; uid: string };
}
```

> **构建者决策标注**：所有卡片一律允许归档与恢复，移除旧模型里冗余的 `archivable` 布尔位（v1 迁移时直接忽略）；`anchorDay` 自动由 `date` 推导，不再作为外露碎参数困扰模型和用户。

### 4.2 环境提示词修复（`src/ENV_PROMPT.md`、`src/world.ts`）

- 将全部占位符改为 Cortico `template.ts`（`[\w.]+`）合法变量名：
  - `{{moments_todo.today}}`：当天公历、星期、农历、节气/节日及法定休/班状态（例：`2026-11-29 周日（农历十月二十）`）
  - `{{moments_todo.countdowns}}`：7 天内或已超期的倒计时 + 挂载待办完成度，最多 8 条 + 剩余条数提示
  - `{{moments_todo.milestones}}`：3 天内纪念日/百天/周年/周期日及近 3 天普通日程，最多 8 条
  - `{{moments_todo.todos}}`：今日到期或高优先级的未完成待办（合并手账待办与已标高优/显式今日到期的活跃外部 `todo.md` 条目），最多 8 条
- `envPromptVars()` 每次被 Core 调用前检查 `this.localDate() !== this.today`，跨午夜自动触发 `refresh()` 并同步刷新当日日历元数据。
- 提示词只陈述客观事实，绝不硬编码说教或角色台词。

### 4.3 日历元数据与法定节假日/调休服务（`src/calendar-meta.ts`、`src/holidays.ts`）

1. **离线日历层（`lunar-javascript`）**：
   - 输入任意 `CivilDate` 或 `year, month`，输出每日：
     - `lunarDay`: 农历简标（初一显示月名如 `冬月`，其余显示 `初二`…`三十`）及完整农历（`十月二十`）
     - `jieQi`: 二十四节气名（若有）
     - `festivals`: 合并传统农历节日（春节、元宵、端午、七夕、中秋、重阳、腊八、除夕等）与常见公历/国际节日（元旦、情人节、白色情人节、妇女节、劳动节、青年节、母亲节、儿童节、父亲节、教师节、国庆节、万圣夜、平安夜、圣诞节等），去重并按重要度排序
2. **法定节假日与调休层（`src/holidays.ts`）**：
   - 公开数据源默认使用 `NateScarlet/holiday-cn` 按年 JSON：
     - 主源：`https://fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/{year}.json`
     - 备源：`https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/{year}.json`
     - 可在配置 `holidays.enabled`（默认 `true`）与 `holidays.sourceTemplate` 自定义（仅允许 HTTPS，回环测试除外）。
   - 解析 `{ days: [{ name, date, isOffDay }] }` 写入原子缓存 `<dataDir>/moments-todo/holidays-{year}.json`（含 `fetchedAt`）。
   - 刷新策略：启动后异步后台拉取当前年（若距年底不足 90 天同时预拉次年），**绝不阻塞 `start()`**；TTL 为当年/次年 7 天、往年 90 天；面板提供「立即更新节假日」按钮；网络失败时保留已有缓存并降级到离线农历+节日，面板同步区显示温和提示而非报错弹窗。
   - **日期格徽标优先级**：右上角角标独立显示法定「休」（鼠尾草绿）或调休「班」（暖琥珀）；格底副标签按「法定节日名 > 传统/国际节日 > 节气 > 农历日」取最简洁的一条，点击该日后在详情卡展示全部节日与节气信息。

### 4.4 本地 `todo.md` 联动与留痕引擎（`src/todo-file.ts`）

1. **解析规则（专为真实 `workspace/todo.md` 风格设计）**：
   - 保留原始换行符风格（`\r\n` vs `\n`）与行号索引。
   - 识别 `## <heading>` 二级标题作为分组 `section`，若标题包含 `YYYY-MM-DD` 则提取为记录日期 `sectionDate`（仅用于分组展示，**不自动当作到期日 `dueDate`**，避免把以往记录分节误标成超期）。
   - 识别顶级列表行：
     - 复选框：`^(\s*[-*]\s+)\[([ xX])\]\s+(.+)$` -> `fileChecked = (x|X)`
     - 普通条目：`^(\s*[-*]\s+)(?!\[[ xX]\])(.+)$` -> `fileChecked = false`
   - 标题与显式日期提取：若正文以 `**标题**：说明` 或 `**标题**: 说明` 开头，自动拆成干净的 `title` 与可展开的 `detail`；否则取首句（≤48 字）作 `title`，全文作 `detail`，不破坏原始文本。仅识别正文标题中显式的绝对日期（`YYYY-MM-DD` 或可按 `sectionDate` 年份解析的 `M月D日`）作为建议/初始 `dueDate`，不猜「明天/下周五」这类相对口语，且支持在手账界面手动修改。
2. **匹配、留痕与卡片进度规则**：
   - 每条以 `sha256(normalize(rawText)).slice(0, 16)` 计算内容指纹；同步时优先按指纹精确匹配，未命中时再按 `section + title` 匹配（兼容伴侣微调正文说明）。
   - **新出现的行**：建一条 `status: 'active'` 的 `FileTodoEntry`，`done = fileChecked`。
   - **文件里仍存在的行**：更新 `rawText`/`title`/`detail`/`section`/`fileChecked`；若文件本身已标 `- [x]` 则同步 `done = true`；若手账侧之前标过 `done = true`（只读模式下文件仍是 `- `），**保留手账侧的 `done = true` 不被冲掉**。
   - **文件里消失的行**（伴侣已从 `todo.md` 删去）：不删除其记录，而是置 `status = 'removed_from_file'`、`removedAt = now`（归档到「时光留痕」列表），保留历史 `done` / `doneAt` / `linkedMomentId`；若后续同名内容重新写回 `todo.md`，恢复为 `active`。
   - **挂载卡片进度统计**：若 `FileTodoEntry` 被手动挂载到某张 Moment 卡片，参与该卡片的 `completed / total` 进度条计算；当条目进入 `removed_from_file` 时，**已完成的条目保留在分子和分母中**（防止伴侣清理 `todo.md` 导致卡片进度倒退），未完成即被删掉的条目不再计入分母（仍在「时光留痕」可见）。
   - **与日历同步的边界**：`FileTodoEntry` **不参与双向 CalDAV 推送**（避免手机改名/删日程无法安全写回自由格式 Markdown），但带有显式 `dueDate` 的未完成活跃条目会以只读事件（`UID: mt-f-<id>@moments-todo`）出现在 `/calendar.ics` 订阅源中。
3. **事件通知与非破坏性勾选回写策略**：
   - **外部磁盘监听静默**：`fs.watch`（400ms 防抖 + 访问时 mtime 复核）检测到 `todo.md` 在磁盘上变动时，**只静默更新本地快照与 `envPromptVars()`，不推送事件**，杜绝伴侣自己改 `todo.md` 时触发自我唤醒死循环。
   - **手账 UI 勾选通知**：人在手账 UI 勾选/取消勾选 `FileTodoEntry` 时，只要 `notifyOnPanelChange` 开启，**绕过默认的 `panelChangePolicy: 'high'` 过滤**，复用 `moments-todo.panel_change`（`origin: 'external'`, `trigger: 'debounce'`）发出客观事实事件，并写明是否已回写文件（如「完成 todo.md 条目 xxx（未改原文件）」或「（已标记原文件 - [x]）」），确保默认只读模式下方案一闭环生效。
   - **原地勾选回写（仅当配置 `todoFileWriteBack === true` 且由人工面板触发 `origin === 'panel'`）**：
     - 伴侣通过工具调用 `mt_todo_toggle` 仅更新 World 自身记录与留痕，不绕过她的 Git 工作区直接改文件。
     - 人工勾选时：重读文件计算当前 SHA-256 并重新定位目标行 -> 只替换该行的列表前缀（`- text` / `- [ ] text` -> `- [x] text`；取消勾选 `- [x] text` -> `- [ ] text`），保持原缩进、原换行符与其余全部字节不变，经临时文件原子 `rename` 写回（带 Windows 占用有限重试）。绝不新增行或删除行；若目标行刚被删掉，仅保留本地留痕并温和提示。
4. **配置项**：
   - `todoFilePath`（默认 `''`，`x-hot: true`；Cortico WebUI 同步抽屉提供原生 `ctx.pickPath()` 一键选文件）
   - `todoFileWriteBack`（默认 `false`，`x-hot: true`，标 `x-warning: true` 提示若指向伴侣工作区会产生未提交 Git 改动）。

### 4.5 双向 CalDAV 同步加固（`src/sync/caldav.ts`、`src/ics.ts`）

针对审阅出的 4 个隐患逐一修复：
1. **双端冲突显式化（不再静默覆盖）**：
   - 当拉取远端更新/删除时，若检测到本地自上次 `link.fingerprint` 后也有未推送改动，**中止该条目的自动覆盖**，将双端快照写入 `state.sync.conflicts`，并更新 `syncStatus.conflicts` 计数。
   - 冲突解决仅由**人工在面板（Cortico WebUI 与手机同步抽屉）操作**（不交给伴侣工具单方面裁决覆盖），提供 `resolve_conflict(conflictId, choice: 'keep_local' | 'keep_remote' | 'keep_both')`：
     - `keep_local`：以新 ETag 推送手账版本；
     - `keep_remote`：采纳手机版本写入本地；
     - `keep_both`：保留手账原条目，同时把手机版本另存为一条新卡片（分配新 UID/ID），零数据丢失。
   - 伴侣调用 `mt_sync_now` 时返回 `conflicts` 数量与冲突摘要列表，便于她在聊天里提醒，但不执行破坏性覆盖。
2. **区分普通日程（`event`）与时刻保留**：
   - 从远端导入的非循环 `VEVENT` 默认建为 `kind: 'event'`（不再强制当倒计时），并解析本地时区的 `startTime` / `endTime`（`HH:mm`）；全天事件则不设 `startTime`。
   - 推送带 `startTime` 的 `event` 时生成带时间段的 `DTSTART`/`DTEND`（按部署时区转为 UTC `YYYYMMDDTHHMMSSZ`），全天卡片继续使用 `VALUE=DATE`。
   - 保留现有 `updateBody()` 对远端原 iCalendar 额外属性（`LOCATION`、`ATTENDEE`、非标准 `RRULE` 等）的保留能力。
3. **服务商兼容性与批读容错**：
   - 允许重定向到与 `serverUrl` 同源，或同根域名的子域（如 `*.icloud.com`、`*.fastmail.com`、`*.feishu.cn`、`*.nextcloud.*` 等），依然拒绝跨无关站点或非回环明文 HTTP。
   - 批读 `fetchCalendarObjects` 时规范化 URL（处理尾部斜杠和百分号编码），若某条在拉取间隙已被远端删除而返回数量少于请求数，将其归类为 `removed` 继续完成同步，不再整轮失败。
4. **只读 `.ics` 保留**：`/calendar.ics?token=...` 与下载接口完整保留，包含未归档卡片（含 `event` 的时刻支持）与有到期日的未完成待办。

### 4.6 精简后的工具面（`src/tools.ts`）

保持 10 个核心工具名称兼容，参数大幅瘦身：
- `mt_moment_list`：`kind`（含 `event`）、`from`、`to`、`keyword`、`recent`、`includeArchived`、`offset`、`limit`
- `mt_moment_add` / `mt_moment_update`：`title`、`kind`、`date`、`startTime`（可选/null 清空）、`endTime`（可选/null 清空）、`frequency`、`lunar`（`boolean`：是否同时按农历计算周年；或传 `{ month, day, leap?, year? }` 指定农历起算，传 `false`/`null` 清除）、`leadDays`、`pinned`、`tag`、`note`、`archived`（去掉冗余 `useLunar`、`anchorDay`、`archivable`）
- `mt_moment_delete`：`id`、`cascadeTodos?`
- `mt_todo_list`：`source?: 'all' | 'journal' | 'file' | 'archived'`、`done`、`priority`、`linkedMomentId`、`dueBefore`、`offset`、`limit`
- `mt_todo_add`：`title`、`note`、`priority`、`dueDate`、`linkedMomentId`、`done`
- `mt_todo_toggle`：`id`（支持手账待办与 `md-*` 外部待办）、`done?`
- `mt_todo_update`：`id`、`title`、`note`、`done`、`priority`、`dueDate`、`linkedMomentId`（对 `md-*` 条目可更新手账侧优先级、到期日与挂载卡片）
- `mt_todo_delete`：`id`（仅删除手账自建待办，保护外部 `todo.md` 原文件）
- `mt_sync_now`：立即执行 CalDAV 双向同步并返回拉取/推送/待解决冲突数

---

## 5. 前端视觉与交互设计方案（两轮设计计划）

### 5.1 第一轮：设计 Token 系统与布局构思

- **主题隐喻**：**「桃笺与鎏金火漆」**（日系手工定页手账 × 柔和樱雾纸笺 × 香槟金箔印章），零外部位图素材，全靠精细 CSS 纸纹/点阵底纹、分层温暖阴影与手绘感内联 SVG 徽章营造浪漫可爱的实体手账触感。
- **核心色板（明暗双主题独立配色）**：
  - **晨樱浅色（默认）**：
    - `--mtj-paper`: `#FDF6F5`（微醺樱雾手账纸底，叠加极轻 `20px` 暖玫瑰点阵底纹）
    - `--mtj-card`: `#FFFDFC`（温润象牙白笺纸，边框 `#EED8DC`）
    - `--mtj-ink`: `#3B2630`（深梅子墨色，柔和不冷硬；辅色 `#7E5F6D`）
    - `--mtj-rose`: `#C94A6E`（覆盆子玫瑰主强调，浪漫明快）
    - `--mtj-gold`: `#C89446`（香槟金箔，用于周年火漆印、进度条与纪念高亮）
    - `--mtj-sage`: `#4E8A72`（鼠尾草绿，用于法定「休」角标与完成印章）
    - `--mtj-amber`: `#C46B3B`（暖琥珀，用于调休「班」角标与超期提示）
  - **月夜深色**：
    - `--mtj-paper`: `#1A141D`（绒感星夜紫黑），`--mtj-card`: `#251D2A`，边框 `#3D2F44`
    - `--mtj-ink`: `#F7EAEE`，辅色 `#BCA6B1`
    - `--mtj-rose`: `#F07A9B`，`--mtj-gold`: `#E6B86A`，`--mtj-sage`: `#7AC4A4`，`--mtj-amber`: `#E28E5F`
- **字体系统**：
  - 标题 / 手账抬头 / 纪念日大数字：`'LXGW WenKai', 'Kaiti SC', 'STKaiti', 'KaiTi', 'Songti SC', Georgia, serif`（自带手写书信与手账温润气质，离线回退系统楷体/宋体）
  - 正文 / 日历格 / 控件：`'PingFang SC', 'HarmonyOS Sans SC', 'Microsoft YaHei UI', system-ui, sans-serif`，数字一律 `tabular-nums`
- **布局结构（桌面双页摊开手账 / 手机单栏底栏）**：

```text
Desktop (Cortico WebUI & 桌面浏览器 >= 860px):
+-----------------------------------------------------------------------+
|  [SVG 丝带书签] 拾光手账   2026年11月29日 · 农历十月二十 · [休/节日]   |
|  [日历 · 拾光]  [待办 · 心愿 (7)]          [同步与连接 ●]  [明/暗]    |
+-----------------------------------------------------------------------+
|  == 顶部拾光横幅（极轻和纸胶带角标） ==                                |
|  [火漆印] 相伴纪念 · Day 128（距200天还有72天）  |  下一场奔赴 · D-3   |
+-----------------------------------------------------------------------+
|  左页：交互月历（约 58%）            | 右页：选中日详情 & 近期时间轴    |
|  < 2026年11月 >  [回到今天]          | 11月29日 周日 · 十月二十         |
|  一  二  三  四  五  六  日          | [当日节日/节气/调休标签]         |
|  [格: 日期 + 农历/节日 + 休/班 + 点] | • 当日日程/死线卡片              |
|  ...                                | • [+ 记下这一天]                 |
|                                     | ────────────────────────         |
|                                     | 近期卡片筛选 [全部|纪念|倒数|日程]|
|                                     | [纪念日/倒计时卡 + 金箔进度条]    |
+-----------------------------------------------------------------------+

待办板块视图：
+-----------------------------------------------------------------------+
| [+ 记一条新待办...  | 优先级 | 到期日 | 挂载到卡片 | 添加]              |
| 筛选：[未完成] [手账待办] [todo.md] [已完成] [时光留痕 (12)]            |
+-----------------------------------------------------------------------+
| ▸ 挂载在卡片下的待办（可按卡片折叠，顶部带金箔完成进度条）               |
| ▸ 来自 todo.md（按 ## 2026-11-29 日期分节，带回形针角标与展开说明）     |
| ▸ 独立手账待办（心形/圆圈手绘勾选框，点击带轻快盖章动效）               |
+-----------------------------------------------------------------------+

Mobile (< 860px):
- 顶部紧凑日期与今日提醒条 -> 主内容单栏滑动（月历在上、选中日与时间轴在下）
- 底部固定手账导航栏：[日历] [待办] [同步] + 悬浮玫瑰「+」快速新增按钮
```

- **双端统一架构与安全权限分层**：
  - 抽取 `src/ui/` 共享渲染模块，通过 `JournalAdapter`（含 `capabilities.admin` 标志）隔离传输与权限：
    - **Cortico WebUI（`src/webui/client.ts`，`admin: true`）**：通过 `ctx.invoke('journal', ...)` + `ctx.pickPath` + `ctx.setConfig` + `ctx.ui.toast/confirm` 驱动。同步抽屉提供完整管理能力：局域网二维码、链接与 `.ics` 复制、重置令牌、`todo.md` 文件选择与回写开关、节假日数据源刷新、CalDAV 密码保存/测试连接/选日历（`serverUrl` / `username` / `enabled` 等重启生效项保持在 Cortico 设置页签，抽屉内展示当前配置摘要）、立即同步与冲突解决。
    - **独立手机/局域网页（`src/mobile/client.ts`，`admin: false`）**：通过同源 `/api/*` `fetch` + 轻量内置 Toast/Modal 驱动，保持明文局域网 HTTP 最小权限面——同步抽屉只开放**状态查看、`.ics` 下载/复制、立即同步、更新节假日数据、冲突解决与 `todo.md` 只读状态展示**，绝不在局域网 HTTP 暴露宿主文件路径选择、CalDAV 密码写入或令牌重置接口，CSP 保持严格的 `default-src 'none'`。

### 5.2 第二轮：自检与减法修订（Anti-Cliché Review）

对照常见 AI 页面毛病做减法校正：
1. **避开「通用奶油+陶土橙」模板味**：采用偏梅子墨 + 樱雾玫瑰 + 香槟金 + 鼠尾草绿的文具手账色系，与冷清后台和千篇一律的奶油陶土明显区分。
2. **克制装饰，把华丽感集中在一处**：
   - 和纸胶带贴纸条与火漆印徽章**只用在顶部拾光横幅和纪念日卡片**，月历格子保持通透留白（每格最多显示公历日、一条最优先副标、右上角极小 `休`/`班` 和底端 1–3 颗彩点），避免花哨杂乱。
   - 待办列表行保持利落高信息密度，仅在勾选瞬间播放一次轻快的手绘勾画动画（严格遵循 `prefers-reduced-motion`）。
3. **表单大幅减负**：新增卡片弹窗按类型渐进披露——默认只需「类型 + 标题 + 日期」，时间/农历/提醒天数/标签收在可展开的「更多细节」折区里，告别原来的 14 字段压迫感。
4. **文案去机械化**：空态不是冷冰冰的「暂无数据」，而是有引导动作的短句（如「这一天还是空白的纸页，记一件期待的小事吧」），错误提示清晰说清原因和修复办法。

---

## 6. 留给构建者的细节（Left to Builder）

- 具体的内联 SVG 图形绘制（书签、火漆印、樱花小标、回形针、勾选动画）、CSS 响应式断点微调与局部键盘快捷键；
- `src/server.ts` 新增 `/api/calendar?year=&month=`、`/api/holidays/refresh`、`/api/conflicts/:id/resolve`、`/api/todo-file/toggle` 等同源路由与 CSP 哈希计算；
- 现有测试套件更新与新增覆盖：真实 `renderTemplate` 校验、法定节假日缓存/降级测试、`todo.md` 解析/只读/回写/删行留痕测试、CalDAV 冲突保留与三选一解决/带时刻 `event` 双向同步测试。

---

## 7. 待确认事项与默认决定（Calls Made）

以下几处作为本设计的默认决定（已由独立构建审查核对无冲突），如有不同偏好可直接调整：
1. **新展示名**：暂定中文 **「拾光手账」** / 英文 **Keepsake Journal**（保留内部 World id `moments-todo` 保证零迁移成本）。
2. **`todo.md` 联动细则**：安装后 `todoFilePath` 留空、`todoFileWriteBack` 默认关闭；人工在手账勾选外部待办默认绕过 `high` 限制发出通知事件确保只读闭环生效；外部磁盘改动静默刷新防循环唤醒；开启写回后仅对人工 UI 点击回写 `- [x]`；`## YYYY-MM-DD` 仅作分组记录日不当到期日；外部待办不推双向 CalDAV（有显式到期日的活跃项进只读 `.ics`）。
3. **日历节假日数据源**：默认走 `NateScarlet/holiday-cn`（jsDelivr 主源 + GitHub 备源）按年缓存，支持配置替换或关闭联网。
4. **同步安全与工具面**：保留 10 个 `mt_*` 工具名向后兼容；CalDAV 双端冲突由人工在 UI 三选一解决（不让模型单方面覆盖手机日程）；宿主文件路径选择、CalDAV 密码与重置令牌仅限 Cortico WebUI 本机管理面板，不暴露给局域网明文 HTTP。
