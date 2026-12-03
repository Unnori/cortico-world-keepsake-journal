import { readFileSync } from 'node:fs';
import { estimateTokens } from 'cortico/core/util.ts';
import { describe, expect, it } from 'vitest';
import { KEEPSAKE_JOURNAL } from '../src/definition.ts';
import { KJ_EVENT_LIST } from '../src/events.ts';
import { KJ_TOOL_DECLS } from '../src/tools.ts';

describe('Prompt budget, describe alignment, and cross-World isolation', () => {
  const promptText = readFileSync(new URL('../src/ENV_PROMPT.md', import.meta.url), 'utf8');
  const describeJson = JSON.parse(readFileSync(new URL('../describe.json', import.meta.url), 'utf8'));

  it('stays within Unnori standard-tier token budgets with 8 concise read/write-separated tools', () => {
    const rendered = promptText.replace(/\{\{[^}]+\}\}/g, '2026-09-14 周一（农历八月初四）');
    expect(estimateTokens(rendered)).toBeLessThanOrEqual(350);

    expect(KJ_TOOL_DECLS).toHaveLength(8);
    const toolsJson = JSON.stringify(
      KJ_TOOL_DECLS.map(({ name, description, parameters }) => ({ type: 'function', name, description, parameters })),
    );
    expect(estimateTokens(toolsJson)).toBeLessThanOrEqual(2200);

    const avgDesc = KJ_TOOL_DECLS.reduce((sum, t) => sum + [...t.description].length, 0) / KJ_TOOL_DECLS.length;
    expect(avgDesc).toBeLessThanOrEqual(75);
  });

  it('keeps ENV_PROMPT.md synced with describe.json, free of forbidden copy, and events hyphen-free', () => {
    expect(describeJson.prompts[0].content.replace(/\r\n?/g, '\n').trim()).toBe(promptText.replace(/\r\n?/g, '\n').trim());
    expect(promptText).not.toMatch(/主人|大肥鱼|他|她|快夸夸|务必回复/);
    expect(promptText).not.toMatch(/\b(?:wechat_send|wecom_send|pet_say|qq_draft|astrbot_send)\w*\b/);
    for (const ev of KJ_EVENT_LIST) {
      expect(ev.type.split('.').some((seg) => seg.includes('-'))).toBe(false);
    }
  });

  it('never reads ctx.botDir during create(), envPromptVars(), or webUi()', () => {
    const cfg = KEEPSAKE_JOURNAL.defaults();
    const fakeCtx = {
      cfg,
      timezone: 'Asia/Shanghai',
      dataDir: 'memory-unused',
      secret: () => '',
      storeSecret: () => undefined,
      persist: () => undefined,
      get botDir(): string {
        throw new Error('Cross-World isolation violation: must not read ctx.botDir');
      },
    } as unknown as Parameters<typeof KEEPSAKE_JOURNAL.create>[0];

    const instance = KEEPSAKE_JOURNAL.create(fakeCtx);
    expect(instance.envPromptVars?.()).toBeNull();
    expect(instance.webUi?.('zh').panels).toHaveLength(1);
    expect(instance.webUi?.('en').label).toBe('Keepsake Journal');
  });
});
