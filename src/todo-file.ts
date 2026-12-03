import { createHash } from 'node:crypto';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isCivilDate, toCivilDate } from './date-calc.ts';
import type { CivilDate, FileTodoEntry, JournalState } from './model.ts';

export interface ParsedTodoLine {
  lineIndex: number;
  indent: string;
  bullet: string;
  hasCheckbox: boolean;
  fileChecked: boolean;
  section: string;
  sectionDate?: CivilDate;
  rawText: string;
  title: string;
  detail: string;
  fingerprint: string;
  explicitDueDate?: CivilDate;
}

export interface TodoFileSyncSummary {
  configured: boolean;
  path: string;
  readable: boolean;
  activeCount: number;
  traceCount: number;
  writeBack: boolean;
  lastLoadedAt: string;
  error: string;
}

const HEADING_RE = /^##\s+(.+?)\s*$/;
const BULLET_RE = /^(\s*)([-*]\s+)(?:\[([ xX])\]\s+)?(.+?)\s*$/;
const DATE_RE = /(\d{4}-\d{2}-\d{2})/g;
const LEADING_TAG_DATE_RE = /^\((\d{4}-\d{2}-\d{2})\)\s*/;
const BOLD_LEAD_RE = /^\*\*([^*]+?)\*\*(?:\s*[：:—\-–]\s*|\s+)(.*)$/;
const SPLIT_COLON_RE = /(?:：|(?<!\d):(?!\d))\s*/;
const CN_MONTH_DAY_RE = /(\d{1,2})月(\d{1,2})日/;

function indentWidth(indent: string): number {
  let width = 0;
  for (const ch of indent) width += ch === '\t' ? 2 : 1;
  return width;
}

/** True when a bold lead like `2026-12-02 12:00（已设闹钟）` or `2026-12-02（第14周周三）10:05–11:40 · 考场 3-510` is pure schedule metadata with no task subject. */
function isScheduleMetaOnly(lead: string): boolean {
  if (!DATE_RE.test(lead)) {
    DATE_RE.lastIndex = 0;
    return false;
  }
  DATE_RE.lastIndex = 0;
  const residual = lead
    .replace(/\d{4}-\d{2}-\d{2}/g, ' ')
    .replace(/\d{1,2}:\d{2}(?:\s*[–\-~—至]\s*\d{1,2}:\d{2})?/g, ' ')
    .replace(/第\s*\d+\s*周(?:周[一二三四五六日天])?/g, ' ')
    .replace(/周[一二三四五六日天]/g, ' ')
    .replace(/[（(][^）)]*[）)]/g, ' ')
    .replace(/(?:考场|地点|教室)\s*[\w\u4e00-\u9fa5\-]+/g, ' ')
    .replace(/[·•,，。;；:：\-–—/|\s]+/g, '');
  return residual.length === 0;
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function fingerprintText(value: string): string {
  return createHash('sha256').update(normalizeText(value)).digest('hex').slice(0, 16);
}

function stripInlineMarkdown(value: string): string {
  return value.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').trim();
}

function extractHeadingDate(heading: string): CivilDate | undefined {
  const match = /\b(\d{4}-\d{2}-\d{2})\b/.exec(heading);
  return match && isCivilDate(match[1]) ? match[1] : undefined;
}

function splitTitleDetail(rawText: string): { title: string; detail: string; bodyForDate: string } {
  const withoutLeadingDate = rawText.replace(LEADING_TAG_DATE_RE, '').trim();
  const boldMatch = BOLD_LEAD_RE.exec(withoutLeadingDate);
  if (boldMatch) {
    const lead = stripInlineMarkdown(boldMatch[1]).slice(0, 120);
    const rest = stripInlineMarkdown(boldMatch[2]).trim();
    if (lead && rest && isScheduleMetaOnly(lead)) {
      const sentenceEnd = rest.slice(0, 60).search(/[。！？；]/);
      const title = rest.length <= 54
        ? rest
        : rest.slice(0, sentenceEnd >= 8 ? sentenceEnd + 1 : 48).trim() + (sentenceEnd >= 8 ? '' : '…');
      const extraDetail = rest.length > 54 ? `${lead} · ${rest}` : lead;
      return { title, detail: extraDetail.slice(0, 2000), bodyForDate: lead + ' ' + rest.slice(0, 80) };
    }
    const detail = boldMatch[2].trim().slice(0, 2000);
    return { title: lead || stripInlineMarkdown(withoutLeadingDate).slice(0, 60), detail, bodyForDate: lead + ' ' + detail.slice(0, 80) };
  }
  const colonIdx = withoutLeadingDate.search(SPLIT_COLON_RE);
  if (colonIdx > 1 && colonIdx <= 48) {
    const title = stripInlineMarkdown(withoutLeadingDate.slice(0, colonIdx)).slice(0, 120);
    const detail = withoutLeadingDate.slice(colonIdx + 1).trim().slice(0, 2000);
    return { title, detail, bodyForDate: title + ' ' + detail.slice(0, 80) };
  }
  const clean = stripInlineMarkdown(withoutLeadingDate);
  if (clean.length <= 54) {
    return { title: clean, detail: '', bodyForDate: clean };
  }
  const sentenceEnd = clean.slice(0, 60).search(/[。！？；]/);
  const cut = sentenceEnd >= 8 ? sentenceEnd + 1 : 48;
  return {
    title: clean.slice(0, cut).trim() + (sentenceEnd >= 8 ? '' : '…'),
    detail: clean.slice(0, 2000),
    bodyForDate: clean.slice(0, 100),
  };
}

function extractExplicitDueDate(rawText: string, bodyForDate: string, sectionDate?: CivilDate): CivilDate | undefined {
  const cleaned = rawText.replace(LEADING_TAG_DATE_RE, '');
  const head = cleaned.slice(0, 96);
  const matches = [...head.matchAll(DATE_RE)]
    .map((m) => m[1])
    .filter((d): d is CivilDate => isCivilDate(d));
  if (matches.length) {
    // Prefer a future/later explicit date over a logged date if multiple appear in the lead.
    const later = sectionDate ? matches.find((d) => d > sectionDate) : undefined;
    return later ?? matches[0];
  }
  if (sectionDate) {
    const cn = CN_MONTH_DAY_RE.exec(bodyForDate.slice(0, 60));
    if (cn) {
      const year = Number(sectionDate.slice(0, 4));
      const month = Number(cn[1]);
      const day = Number(cn[2]);
      const candidate = toCivilDate(year, month, day);
      if (isCivilDate(candidate)) {
        // Handle December heading referencing January next year.
        if (candidate < sectionDate && Number(sectionDate.slice(5, 7)) >= 11 && month <= 2) {
          const nextYear = toCivilDate(year + 1, month, day);
          if (isCivilDate(nextYear)) return nextYear;
        }
        return candidate;
      }
    }
  }
  return undefined;
}

export function parseTodoMarkdown(content: string): { eol: '\r\n' | '\n'; items: ParsedTodoLine[] } {
  const eol: '\r\n' | '\n' = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  const items: ParsedTodoLine[] = [];
  let section = '';
  let sectionDate: CivilDate | undefined;
  let activeParent: ParsedTodoLine | null = null;
  let activeParentIndent = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const heading = HEADING_RE.exec(line);
    if (heading) {
      section = heading[1].trim();
      sectionDate = extractHeadingDate(section);
      activeParent = null;
      activeParentIndent = 0;
      continue;
    }
    const bullet = BULLET_RE.exec(line);
    if (!bullet) {
      if (line.trim() === '') {
        activeParent = null;
        activeParentIndent = 0;
      }
      continue;
    }
    const [, indent, marker, check, rawText] = bullet;
    const cols = indentWidth(indent);
    const hasCheckbox = check !== undefined;

    // Checkbox-less indented sub-bullets belong to their parent task as detail notes & fallback due dates.
    if (!hasCheckbox && activeParent && cols > activeParentIndent) {
      const subClean = stripInlineMarkdown(rawText);
      if (subClean) {
        activeParent.detail = activeParent.detail
          ? `${activeParent.detail}\n${subClean}`.slice(0, 2000)
          : subClean.slice(0, 2000);
        if (!activeParent.explicitDueDate) {
          activeParent.explicitDueDate = extractExplicitDueDate(rawText, subClean, sectionDate);
        }
      }
      continue;
    }

    // Ignore deeply indented checkbox lines (> 2 cols) only when there's no parent, or keep <= 2 cols top-level.
    if (cols > 2 && activeParent) continue;

    const fileChecked = check === 'x' || check === 'X';
    const { title, detail, bodyForDate } = splitTitleDetail(rawText);
    if (!title) continue;
    const parsedItem: ParsedTodoLine = {
      lineIndex: i,
      indent,
      bullet: marker,
      hasCheckbox,
      fileChecked,
      section,
      sectionDate,
      rawText,
      title,
      detail,
      fingerprint: fingerprintText(rawText),
      explicitDueDate: extractExplicitDueDate(rawText, bodyForDate, sectionDate),
    };
    items.push(parsedItem);
    activeParent = parsedItem;
    activeParentIndent = cols;
  }
  return { eol, items };
}

export function normalizeSourcePath(filePath: string): string {
  const trimmed = filePath.trim();
  return trimmed ? resolve(trimmed) : '';
}

export function syncParsedTodoFile(
  draft: JournalState,
  sourcePath: string,
  parsed: readonly ParsedTodoLine[],
  now: Date,
): boolean {
  const normalized = normalizeSourcePath(sourcePath);
  if (!normalized) return false;
  const nowIso = now.toISOString();
  let changed = false;

  const existingForFile = Object.values(draft.fileTodos).filter((entry) => entry.sourcePath === normalized);
  const byFingerprint = new Map<string, FileTodoEntry[]>();
  const bySectionTitle = new Map<string, FileTodoEntry[]>();
  for (const entry of existingForFile) {
    const fpList = byFingerprint.get(entry.fingerprint) ?? [];
    fpList.push(entry);
    byFingerprint.set(entry.fingerprint, fpList);
    const key = entry.section + '\n' + entry.title;
    const stList = bySectionTitle.get(key) ?? [];
    stList.push(entry);
    bySectionTitle.set(key, stList);
  }

  const matchedIds = new Set<string>();
  const take = (list: FileTodoEntry[] | undefined) => {
    if (!list) return undefined;
    return list.find((entry) => !matchedIds.has(entry.id));
  };

  for (const item of parsed) {
    const match = take(byFingerprint.get(item.fingerprint)) ??
      take(bySectionTitle.get(item.section + '\n' + item.title));

    if (match) {
      matchedIds.add(match.id);
      const prevFileChecked = match.fileChecked;
      let nextDone = match.done;
      let nextDoneAt = match.doneAt;
      if (item.fileChecked && !match.done) {
        nextDone = true;
        nextDoneAt = nowIso;
      } else if (!item.fileChecked && prevFileChecked) {
        // File itself explicitly changed from - [x] back to - [ ] / - .
        nextDone = false;
        nextDoneAt = undefined;
      }

      const dirty = match.rawText !== item.rawText ||
        match.title !== item.title ||
        match.detail !== item.detail ||
        match.section !== item.section ||
        match.sectionDate !== item.sectionDate ||
        match.fileChecked !== item.fileChecked ||
        match.done !== nextDone ||
        match.status !== 'active' ||
        match.lineIndex !== item.lineIndex;

      if (dirty) {
        draft.fileTodos[match.id] = {
          ...match,
          section: item.section,
          sectionDate: item.sectionDate,
          title: item.title,
          detail: item.detail,
          rawText: item.rawText,
          fingerprint: item.fingerprint,
          fileChecked: item.fileChecked,
          done: nextDone,
          doneAt: nextDoneAt,
          status: 'active',
          removedAt: undefined,
          lineIndex: item.lineIndex,
          updatedAt: nowIso,
        };
        changed = true;
      }
    } else {
      let id = 'md-' + item.fingerprint;
      let suffix = 2;
      while (draft.fileTodos[id]) {
        id = 'md-' + item.fingerprint + '-' + suffix++;
      }
      matchedIds.add(id);
      draft.fileTodos[id] = {
        id,
        sourcePath: normalized,
        section: item.section,
        sectionDate: item.sectionDate,
        title: item.title,
        detail: item.detail,
        rawText: item.rawText,
        fingerprint: item.fingerprint,
        done: item.fileChecked,
        doneAt: item.fileChecked ? nowIso : undefined,
        fileChecked: item.fileChecked,
        status: 'active',
        priority: 'normal',
        dueDate: item.explicitDueDate,
        lineIndex: item.lineIndex,
        updatedAt: nowIso,
      };
      changed = true;
    }
  }

  // Transition disappeared lines to keepsake traces without touching the file.
  for (const entry of existingForFile) {
    if (entry.status === 'active' && !matchedIds.has(entry.id)) {
      draft.fileTodos[entry.id] = {
        ...entry,
        status: 'removed_from_file',
        removedAt: nowIso,
        lineIndex: -1,
        updatedAt: nowIso,
      };
      changed = true;
    }
  }

  return changed;
}

async function atomicWriteWithRetry(filePath: string, content: string): Promise<void> {
  const tmp = filePath + '.mt-tmp-' + process.pid;
  let lastError: unknown;
  try {
    await writeFile(tmp, content, 'utf8');
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await rename(tmp, filePath);
        return;
      } catch (err) {
        lastError = err;
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== 'EBUSY' && code !== 'EPERM') throw err;
        await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
      }
    }
    throw lastError;
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

export async function readTodoFileSnapshot(filePath: string): Promise<{ mtimeMs: number; size: number; content: string }> {
  const normalized = normalizeSourcePath(filePath);
  const info = await stat(normalized);
  const content = await readFile(normalized, 'utf8');
  return { mtimeMs: info.mtimeMs, size: info.size, content };
}

/**
 * Non-destructively marks a matching line in todo.md as `- [x]` or `- [ ]`.
 * Preserves indentation, BOM, line endings, headings, and every other line verbatim. Never deletes lines.
 */
export async function writeBackTodoCheck(
  filePath: string,
  entry: FileTodoEntry,
  checked: boolean,
): Promise<{ written: boolean; reason?: string; reasonCode?: 'unconfigured' | 'not_found' }> {
  const normalized = normalizeSourcePath(filePath);
  if (!normalized) return { written: false, reasonCode: 'unconfigured', reason: '未配置外部待办文件路径。' };
  let raw: string;
  try {
    raw = await readFile(normalized, 'utf8');
  } catch (error) {
    return { written: false, reason: error instanceof Error ? error.message : String(error) };
  }

  const hasBom = raw.startsWith('\uFEFF');
  const body = hasBom ? raw.slice(1) : raw;
  const { eol, items } = parseTodoMarkdown(body);
  const target = items.find((item) => item.lineIndex === entry.lineIndex && item.fingerprint === entry.fingerprint) ??
    items.find((item) => item.fingerprint === entry.fingerprint) ??
    items.find((item) => item.section === entry.section && item.title === entry.title);

  if (!target) {
    return { written: false, reasonCode: 'not_found', reason: '原文件中已找不到对应条目，已在手账保留留痕。' };
  }

  const lines = body.split(/\r?\n/);
  const mark = checked ? '[x]' : '[ ]';
  const nextLine = `${target.indent}${target.bullet}${mark} ${target.rawText}`;
  if (lines[target.lineIndex] === nextLine) {
    return { written: true };
  }
  lines[target.lineIndex] = nextLine;
  const output = (hasBom ? '\uFEFF' : '') + lines.join(eol);
  await atomicWriteWithRetry(normalized, output);
  return { written: true };
}
