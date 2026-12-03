/** 单一事件声明源：同时驱动运行时推送与 WorldDefinition.describe.events。 */
import type { EventEnvelope, TriggerMode } from 'cortico/core/types.ts';
import { nowIso } from 'cortico/core/util.ts';

export interface JournalEventSpec {
  readonly type: string;
  readonly origin: EventEnvelope['origin'];
  readonly trigger: TriggerMode;
  readonly description: { readonly zh: string; readonly en: string };
}

/** 遵循 Cortico/AGENTS.md §2：<id>.<noun>，段内不使用连字符。 */
export const KJ_EVENTS = {
  reminder: {
    type: 'keepsake_journal.reminder',
    origin: 'external',
    trigger: 'flush',
    description: {
      zh: '卡片进入提醒日、到达里程碑或当日日程提醒。',
      en: 'A card reached a reminder date, milestone, or event day.',
    },
  },
  panel: {
    type: 'keepsake_journal.panel_change',
    origin: 'external',
    trigger: 'debounce',
    description: {
      zh: '手账面板新增卡片、勾选待办、标记外部 todo.md 或变更单日调课。',
      en: 'Cards, todos, linked todo.md entries, or timetable overrides changed in the journal.',
    },
  },
  caldav: {
    type: 'keepsake_journal.caldav_synced',
    origin: 'external',
    trigger: 'debounce',
    description: {
      zh: '远端日历日程新增、修改或删除。',
      en: 'Remote calendar events were added, updated, or deleted.',
    },
  },
} as const satisfies Record<string, JournalEventSpec>;

export const KJ_EVENT_LIST: ReadonlyArray<JournalEventSpec> = Object.values(KJ_EVENTS);

export function buildJournalEvent(
  spec: JournalEventSpec,
  worldId: string,
  timezone: string,
  now: Date,
  text: string,
): Omit<EventEnvelope, 'cursor'> {
  return {
    type: spec.type,
    ts: nowIso(timezone, now),
    source: worldId,
    origin: spec.origin,
    senderKey: worldId,
    text,
  };
}
