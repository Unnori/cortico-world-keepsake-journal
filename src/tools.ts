import type { ToolDef } from 'cortico/core/types.ts';
import { frequencies, momentKinds, overrideKinds, priorities, todoRepeatAnchors } from './model.ts';

const date = { type: 'string', description: 'YYYY-MM-DD' };
const optTime = { type: ['string', 'null'], description: 'HH:mm或null' };
const id = { type: 'string' };
const str = { type: 'string' };
const bool = { type: 'boolean' };
const int = { type: 'integer' };
const optInt = { type: ['integer', 'null'] };
const page = { offset: int, limit: int };

const momentKind = { type: 'string', enum: [...momentKinds] };
const todoPriority = { type: 'string', enum: [...priorities] };
const linkId = { type: ['string', 'null'] };

const profileSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id,
    name: str,
    slotsText: { type: 'string', description: '08:00-08:45,...' },
  },
  required: ['id', 'name'],
};

const sessionSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id,
    dayOfWeek: int,
    weeks: { type: ['string', 'array'], items: int, description: '1-16/1-16单或周数组' },
    startSlot: int,
    endSlot: int,
    startTime: str,
    endTime: str,
    location: str,
    teacher: str,
    note: str,
  },
  required: ['dayOfWeek', 'weeks'],
};

const courseSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id,
    title: str,
    teacher: str,
    color: str,
    credits: { type: ['number', 'null'] },
    note: str,
    archived: bool,
    sessions: { type: 'array', items: sessionSchema },
  },
  required: ['title', 'sessions'],
};

function declare(
  name: string,
  description: string,
  tags: ToolDef['tags'],
  properties: Record<string, unknown> = {},
  required: string[] = [],
): Omit<ToolDef, 'handler'> {
  return { name: 'kj_' + name, description, tags, parameters: { type: 'object', additionalProperties: false, properties, required } };
}

export const KJ_TOOL_DECLS = [
  declare('moment_list', '分页查询时光卡片及挂载待办进度。', ['read', 'snapshot'], {
    ...page,
    kind: momentKind,
    from: date,
    to: date,
    keyword: str,
    recent: bool,
    includeArchived: bool,
  }),

  declare('moment_write', '新增、更新或删除时光卡片（倒计时/纪念日/生日/周期/日程）。', ['write'], {
    action: { type: 'string', enum: ['add', 'update', 'delete'] },
    id,
    title: str,
    kind: momentKind,
    date,
    startTime: optTime,
    endTime: optTime,
    frequency: { type: 'string', enum: [...frequencies] },
    lunar: {
      type: ['boolean', 'object', 'null'],
      description: 'true推导，对象锚点，null清空',
      properties: { year: int, month: int, day: int, leap: bool },
      required: ['month', 'day'],
      additionalProperties: false,
    },
    leadDays: { type: 'array', items: int },
    milestoneDays: { type: ['array', 'null'], items: int, description: '自定里程碑天数' },
    isBirthday: { type: 'boolean', description: '生日卡(title填昵称)' },
    birthYear: optInt,
    pinned: bool,
    tag: str,
    note: str,
    archived: bool,
    cascadeTodos: bool,
  }, ['action']),

  declare('todo_list', '分页查询手账待办、todo.md 条目或留痕，可按完成态/关键词/卡片/课程筛选。', ['read', 'snapshot'], {
    ...page,
    source: { type: 'string', enum: ['all', 'journal', 'file', 'archived'], description: '默认all' },
    done: { type: 'boolean', description: 'true已完成/false未完成' },
    keyword: str,
    priority: todoPriority,
    linkedMomentId: linkId,
    linkedCourseId: linkId,
    dueBefore: date,
  }),

  declare('todo_write', '新增、更新、标记完成/重开、切换或删除待办（支持周期待办顺延、md-* 外部条目及批量完成）。', ['write'], {
    action: { type: 'string', enum: ['add', 'update', 'complete', 'reopen', 'toggle', 'delete'] },
    id,
    ids: { type: 'array', items: str, description: '批量完成/重开/切换ID列表' },
    title: str,
    note: str,
    done: { type: 'boolean', description: '是否已完成' },
    priority: todoPriority,
    dueDate: { type: ['string', 'null'], description: 'YYYY-MM-DD或null' },
    repeat: { type: ['string', 'null'], description: 'daily/weekly/monthly或3d/2w，null清空' },
    repeatAnchor: { type: 'string', enum: [...todoRepeatAnchors], description: '默认due' },
    linkedMomentId: linkId,
    linkedCourseId: linkId,
  }, ['action']),

  declare('timetable_get', '查询学期作息、当日/指定日/整周展开课表（含调课）及课程详情。', ['read', 'snapshot'], {
    ...page,
    view: { type: 'string', enum: ['today', 'date', 'week', 'courses', 'overrides', 'summary'] },
    date,
    week: int,
    courseId: { type: 'string', description: '查单门课及待办' },
    includeCancelled: bool,
    includeArchived: bool,
  }),

  declare('timetable_write', '配置学期作息、批量导入课程（优先 compact，缺开学日/周次/作息先核对）或删除课程。', ['write'], {
    action: { type: 'string', enum: ['term', 'upsert', 'delete'] },
    name: str,
    startDate: { type: 'string', description: '第1周周一 YYYY-MM-DD' },
    totalWeeks: int,
    activeProfileId: str,
    earlyClassCutoff: str,
    slotsText: { type: 'string', description: '08:00-08:45,08:55-09:40' },
    confirmDefaultSlots: bool,
    profiles: { type: 'array', items: profileSchema },
    compact: { type: 'string', description: '多行：课程|教师|周几/节次或时段/周次/教室;...|学分|备注' },
    courses: { type: 'array', items: courseSchema },
    replaceAll: bool,
    matchByTitle: bool,
    id,
    cascadeTodos: bool,
  }, ['action']),

  declare('timetable_override', '新增、修改或删除单日调课覆盖（停课/换教室改时/加课/调休换星期）。', ['write'], {
    action: { type: 'string', enum: ['upsert', 'delete'] },
    id,
    date,
    kind: { type: 'string', enum: [...overrideKinds] },
    courseId: { type: 'string', description: 'cancel留空表全天停课' },
    courseTitle: str,
    sessionId: str,
    title: str,
    location: str,
    teacher: str,
    startSlot: optInt,
    endSlot: optInt,
    startTime: optTime,
    endTime: optTime,
    color: str,
    followDayOfWeek: int,
    followWeek: optInt,
    note: str,
  }),

  declare('sync_now', '按当前同步方向执行 CalDAV 日历同步并返回摘要。', ['read', 'act']),
];

const summaries: ReadonlyArray<{ zh: string; en: string }> = [
  { zh: '分页查询时光卡片及挂载待办进度。', en: 'List countdown, anniversary, birthday, recurring, and event cards with linked todo progress.' },
  { zh: '新增、更新或删除倒计时、纪念日、生日、周期或日程卡片。', en: 'Add, update, or delete keepsake cards (countdown, anniversary, birthday, recurring, event).' },
  { zh: '筛选手账待办、todo.md 条目或留痕，支持完成态、关键词与卡片/课程筛选。', en: 'List journal todos, todo.md entries, or traces by completion state, keyword, card, or course.' },
  { zh: '新增、更新、标记完成/重开、切换或删除待办及外部 todo.md 条目。', en: 'Add, update, complete, reopen, toggle, or delete journal todos and linked todo.md entries.' },
  { zh: '查询学期周次、展开课表（含调课）与课程详情。', en: 'Query term week, resolved daily/weekly timetable with overrides, and course details.' },
  { zh: '配置学期作息、批量录入/更新整学期课程或删除课程。', en: 'Configure term schedules, bulk upsert courses (compact or structured), or delete a course.' },
  { zh: '管理单日调课覆盖（停课、换教室改时、加课或调休换星期）。', en: 'Upsert or delete single-day timetable overrides (cancel, modify, extra, day swap).' },
  { zh: '按当前同步方向执行 CalDAV 日历同步并返回冲突摘要。', en: 'Run CalDAV calendar sync under the active direction policy and report summary counts.' },
];

export const KJ_TOOL_SUMMARIES = Object.fromEntries(KJ_TOOL_DECLS.map((tool, index) => [
  tool.name, summaries[index],
]));
