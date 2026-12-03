import { describeTools, type WorldDefinition } from 'cortico/world.ts';
import { KEEPSAKE_JOURNAL_DEFAULTS, type KeepsakeJournalConfigSection } from './config.ts';
import { KJ_EVENT_LIST } from './events.ts';
import { WORLD_ID, WORLD_LABEL } from './strings.ts';
import { KJ_TOOL_DECLS, KJ_TOOL_SUMMARIES } from './tools.ts';
import { KeepsakeJournalWorld } from './world.ts';

export const KEEPSAKE_JOURNAL: WorldDefinition<KeepsakeJournalConfigSection> = {
  id: WORLD_ID,
  label: WORLD_LABEL.zh,
  defaults: () => structuredClone(KEEPSAKE_JOURNAL_DEFAULTS),
  create: (ctx) => new KeepsakeJournalWorld(ctx),
  describe: {
    tools: describeTools(KJ_TOOL_DECLS, KJ_TOOL_SUMMARIES),
    events: [...KJ_EVENT_LIST],
  },
};

export default KEEPSAKE_JOURNAL;
