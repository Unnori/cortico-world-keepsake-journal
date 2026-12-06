import type { FileTodoEntry, Moment, MomentSticker, SyncConflict, Todo, TodoRepeatAnchor, TodoRepeatUnit } from '../model.ts';
import { formatBirthdayPickerDay, formatBirthdayPickerMonth, localizeConflictLocalTitle } from './calendar-locale.ts';
import { getStickerLabel, isBirthdayMoment, MOMENT_STICKER_OPTIONS } from './calendar-marks.ts';
import { fmtUi, formatTodoRepeatLabel, pickBrowserLocale } from './i18n.ts';
import { phosphorSvg, svgIcon } from './icons.ts';
import type { PhosphorIconId } from './phosphor-data.ts';
import type { AccessInfo, CoverPosition, FontCatalogResponse, JournalAdapter, JournalSnapshot } from './types.ts';

type ModalCategory = 'birthday' | 'anniversary' | 'countdown' | 'recurring' | 'event';

interface CategorySpec {
  id: ModalCategory;
  phosphor: PhosphorIconId;
  storeKind: Moment['kind'];
}

const MODAL_CATEGORIES: readonly CategorySpec[] = [
  { id: 'birthday', phosphor: 'cake', storeKind: 'recurring' },
  { id: 'anniversary', phosphor: 'heart', storeKind: 'anniversary' },
  { id: 'countdown', phosphor: 'hourglass-medium', storeKind: 'countdown' },
  { id: 'recurring', phosphor: 'repeat', storeKind: 'recurring' },
  { id: 'event', phosphor: 'sparkle', storeKind: 'event' },
];

const FREQ_KEYS = ['monthly', 'quarterly', 'yearly', 'lunar-yearly', 'lunar-monthly'] as const;
const PRIORITY_KEYS: readonly Todo['priority'][] = ['high', 'normal', 'low'];

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function openModalShell(
  container: HTMLElement,
  adapter: JournalAdapter,
  title: string,
  wide = false,
  subtitle?: string,
  dictOverride?: Record<string, string>,
): { modal: HTMLDivElement; body: HTMLDivElement; close: () => void; signal: AbortSignal } {
  const doc = container.ownerDocument;
  const dict = dictOverride ?? pickBrowserLocale(adapter.language);
  const controller = new AbortController();
  const backdrop = el(doc, 'div', 'mtj-backdrop');
  const modal = el(doc, 'div', wide ? 'mtj-modal wide' : 'mtj-modal');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');

  const head = el(doc, 'div', 'mtj-modal-head');
  const headText = el(doc, 'div', 'mtj-head-stack');
  headText.append(el(doc, 'h3', 'mtj-modal-title', title));
  if (subtitle) headText.append(el(doc, 'p', 'mtj-desc', subtitle));
  const closeBtn = el(doc, 'button', 'mtj-btn icon soft');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', dict['ui.btn.close']);
  closeBtn.append(svgIcon(doc, 'close', 16));
  head.append(headText, closeBtn);

  const body = el(doc, 'div');
  modal.append(head, body);
  backdrop.append(modal);
  container.append(backdrop);

  const close = () => {
    controller.abort();
    backdrop.remove();
  };

  closeBtn.addEventListener('click', close, { signal: controller.signal });
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) close();
  }, { signal: controller.signal });
  doc.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') close();
  }, { signal: controller.signal });
  adapter.signal.addEventListener('abort', close, { once: true });

  return { modal, body, close, signal: controller.signal };
}

export function openMomentModal(
  container: HTMLElement,
  adapter: JournalAdapter,
  snapshot: JournalSnapshot,
  onSaved: () => Promise<void>,
  options: { card?: Moment; defaultDate?: string; defaultKind?: Moment['kind'] | 'birthday' } = {},
) {
  const doc = container.ownerDocument;
  const dict = pickBrowserLocale(adapter.language, snapshot.localeOverlay);
  const card = options.card;
  const { body, close, signal } = openModalShell(
    container,
    adapter,
    card ? dict['ui.modal.moment.titleEdit'] : dict['ui.modal.moment.titleAdd'],
    false,
    undefined,
    dict,
  );
  const form = el(doc, 'form');

  const initialCategory = (): ModalCategory => {
    if (card) {
      if (card.kind === 'recurring' && isBirthdayMoment(card)) return 'birthday';
      return card.kind;
    }
    return options.defaultKind ?? 'countdown';
  };

  let currentCat: ModalCategory = initialCategory();
  let selectedIcon: MomentSticker | '' = card?.icon ?? (currentCat === 'birthday' ? 'cake' : '');

  const kindPicker = el(doc, 'div', 'mtj-kind-picker');
  const kindButtons = new Map<ModalCategory, HTMLButtonElement>();
  for (const spec of MODAL_CATEGORIES) {
    const btn = el(doc, 'button', 'mtj-kind-btn');
    btn.type = 'button';
    btn.append(phosphorSvg(doc, spec.phosphor, 16), el(doc, 'span', '', dict[`ui.modal.moment.cat.${spec.id}.label`]));
    kindPicker.append(btn);
    kindButtons.set(spec.id, btn);
  }
  const catHint = el(doc, 'p', 'mtj-cat-hint');
  form.append(kindPicker, catHint);

  const grid = el(doc, 'div', 'mtj-form-grid');
  const makeField = (label: string, control: HTMLElement, full = false) => {
    const wrap = el(doc, 'label', full ? 'mtj-field full' : 'mtj-field');
    const lbl = el(doc, 'span', '', label);
    wrap.append(lbl, control);
    return { wrap, lbl };
  };

  const titleInput = el(doc, 'input', 'mtj-input');
  titleInput.type = 'text';
  titleInput.required = true;
  titleInput.maxLength = 240;
  titleInput.value = card?.title ?? '';

  const dateInput = el(doc, 'input', 'mtj-input');
  dateInput.type = 'date';
  dateInput.required = true;
  dateInput.value = card?.date ?? options.defaultDate ?? snapshot.today;

  const startTimeInput = el(doc, 'input', 'mtj-input');
  startTimeInput.type = 'time';
  startTimeInput.value = card?.startTime ?? '';

  const endTimeInput = el(doc, 'input', 'mtj-input');
  endTimeInput.type = 'time';
  endTimeInput.value = card?.endTime ?? '';

  const freqSelect = el(doc, 'select', 'mtj-select');
  for (const val of FREQ_KEYS) {
    const opt = el(doc, 'option', '', dict[`ui.freq.${val}`]);
    opt.value = val;
    freqSelect.append(opt);
  }
  freqSelect.value = card?.frequency ?? 'monthly';

  const birthdayCalSelect = el(doc, 'select', 'mtj-select');
  const bOptSolar = el(doc, 'option', '', dict['ui.modal.moment.bdaySolar']);
  bOptSolar.value = 'yearly';
  const bOptLunar = el(doc, 'option', '', dict['ui.modal.moment.bdayLunar']);
  bOptLunar.value = 'lunar-yearly';
  birthdayCalSelect.append(bOptSolar, bOptLunar);
  birthdayCalSelect.value = card?.frequency === 'lunar-yearly' ? 'lunar-yearly' : 'yearly';

  // Birthday 3-part picker: optional birth year + month + day (supports year-less MM-DD!)
  const birthYearInput = el(doc, 'input', 'mtj-input mtj-bday-year');
  birthYearInput.type = 'number';
  birthYearInput.min = '1900';
  birthYearInput.max = '2100';
  birthYearInput.placeholder = dict['ui.modal.moment.yearPlaceholder'];
  birthYearInput.value = card?.birthYear !== undefined ? String(card.birthYear) : '';

  const birthMonthSel = el(doc, 'select', 'mtj-select mtj-bday-part');
  const birthDaySel = el(doc, 'select', 'mtj-select mtj-bday-part');
  const initBMonth = card?.frequency === 'lunar-yearly' && card.lunar
    ? card.lunar.month
    : Number((card?.date ?? options.defaultDate ?? snapshot.today).slice(5, 7));
  const initBDay = card?.frequency === 'lunar-yearly' && card.lunar
    ? card.lunar.day
    : Number((card?.date ?? options.defaultDate ?? snapshot.today).slice(8, 10));

  const populateBirthdayParts = (keepMonth: number, keepDay: number) => {
    const isLunar = birthdayCalSelect.value === 'lunar-yearly';
    birthMonthSel.replaceChildren();
    for (let m = 1; m <= 12; m++) {
      const o = el(doc, 'option', '', formatBirthdayPickerMonth(m, isLunar, adapter.language, dict));
      o.value = String(m);
      birthMonthSel.append(o);
    }
    birthMonthSel.value = String(Math.min(Math.max(1, keepMonth || 1), 12));

    const curMonth = Number(birthMonthSel.value);
    const parsedYear = Number(birthYearInput.value);
    const refYear = Number.isInteger(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100 ? parsedYear : 2000;
    const maxDays = isLunar ? 30 : new Date(Date.UTC(refYear, curMonth, 0)).getUTCDate();
    birthDaySel.replaceChildren();
    for (let d = 1; d <= maxDays; d++) {
      const o = el(doc, 'option', '', formatBirthdayPickerDay(d, isLunar, adapter.language, dict));
      o.value = String(d);
      birthDaySel.append(o);
    }
    birthDaySel.value = String(Math.min(Math.max(1, keepDay || 1), maxDays));
  };
  populateBirthdayParts(initBMonth, initBDay);
  birthdayCalSelect.addEventListener('change', () => populateBirthdayParts(Number(birthMonthSel.value), Number(birthDaySel.value)), { signal });
  birthMonthSel.addEventListener('change', () => populateBirthdayParts(Number(birthMonthSel.value), Number(birthDaySel.value)), { signal });
  birthYearInput.addEventListener('change', () => populateBirthdayParts(Number(birthMonthSel.value), Number(birthDaySel.value)), { signal });

  const birthdayDateRow = el(doc, 'div', 'mtj-bday-row');
  birthdayDateRow.append(birthYearInput, birthMonthSel, birthDaySel);

  // User-defined custom milestone days (anniversary only; blank by default = disabled)
  const milestoneInput = el(doc, 'input', 'mtj-input');
  milestoneInput.type = 'text';
  milestoneInput.placeholder = dict['ui.modal.moment.milestonePlaceholder'];
  milestoneInput.value = (card?.milestoneDays ?? []).join(', ');

  const { wrap: titleWrap, lbl: titleLbl } = makeField(dict['ui.modal.moment.fieldTitle'], titleInput, true);
  const { wrap: dateWrap, lbl: dateLbl } = makeField(dict['ui.modal.moment.fieldDate'], dateInput);
  const { wrap: birthdayDateWrap } = makeField(dict['ui.modal.moment.fieldBirthDate'], birthdayDateRow, true);
  const { wrap: birthdayCalWrap } = makeField(dict['ui.modal.moment.fieldBirthCal'], birthdayCalSelect, true);
  const { wrap: freqWrap } = makeField(dict['ui.modal.moment.fieldFreq'], freqSelect);
  const { wrap: startWrap } = makeField(dict['ui.modal.moment.fieldStart'], startTimeInput);
  const { wrap: endWrap } = makeField(dict['ui.modal.moment.fieldEnd'], endTimeInput);
  const { wrap: milestoneWrap } = makeField(dict['ui.modal.moment.fieldMilestones'], milestoneInput, true);

  // Stationery sticker picker (compact icon row, 0 bot tokens)
  const stickerWrap = el(doc, 'div', 'mtj-field full');
  stickerWrap.append(el(doc, 'span', '', dict['ui.modal.moment.fieldSticker']));
  const stickerRow = el(doc, 'div', 'mtj-sticker-picker');
  const stickerButtons = new Map<MomentSticker | '', HTMLButtonElement>();

  const autoBtn = el(doc, 'button', 'mtj-sticker-btn text-chip', dict['ui.sticker.auto']);
  autoBtn.type = 'button';
  stickerRow.append(autoBtn);
  stickerButtons.set('', autoBtn);

  for (const opt of MOMENT_STICKER_OPTIONS) {
    const label = getStickerLabel(opt, dict);
    const sb = el(doc, 'button', 'mtj-sticker-btn icon-chip');
    sb.type = 'button';
    sb.dataset.tone = opt.tone;
    sb.title = label;
    sb.setAttribute('aria-label', label);
    sb.append(phosphorSvg(doc, opt.phosphor, 15));
    stickerRow.append(sb);
    stickerButtons.set(opt.id, sb);
  }
  const syncStickerSelection = () => {
    for (const [id, btn] of stickerButtons) btn.classList.toggle('active', id === selectedIcon);
  };
  for (const [id, btn] of stickerButtons) {
    btn.addEventListener('click', () => {
      selectedIcon = id;
      syncStickerSelection();
    }, { signal });
  }
  syncStickerSelection();
  stickerWrap.append(stickerRow);

  grid.append(titleWrap, dateWrap, birthdayDateWrap, birthdayCalWrap, freqWrap, startWrap, endWrap, milestoneWrap, stickerWrap);
  form.append(grid);

  const details = el(doc, 'details', 'mtj-details');
  if (card && (card.note || card.tag || card.pinned || (card.leadDays.length && card.kind === 'countdown'))) {
    details.open = Boolean(card.note || card.tag);
  }
  details.append(el(doc, 'summary', '', dict['ui.modal.moment.moreDetails']));
  const extraGrid = el(doc, 'div', 'mtj-form-grid');

  const tagInput = el(doc, 'input', 'mtj-input');
  tagInput.type = 'text';
  tagInput.maxLength = 24;
  tagInput.placeholder = dict['ui.modal.moment.tagPlaceholder'];
  tagInput.value = card?.tag ?? '';

  const leadInput = el(doc, 'input', 'mtj-input');
  leadInput.type = 'text';
  leadInput.placeholder = '7, 3, 1, 0';
  leadInput.value = (card?.leadDays ?? (currentCat === 'countdown' ? [7, 3, 1, 0] : currentCat === 'birthday' ? [7, 1, 0] : [0])).join(', ');

  const pinnedLabel = el(doc, 'label', 'mtj-check-line');
  const pinnedInput = el(doc, 'input');
  pinnedInput.type = 'checkbox';
  pinnedInput.checked = Boolean(card?.pinned);
  const pinnedText = el(doc, 'span', '', dict['ui.modal.moment.pinDefault']);
  pinnedLabel.append(pinnedInput, pinnedText);
  const pinnedWrap = el(doc, 'div', 'mtj-field full');
  pinnedWrap.append(pinnedLabel);

  const noteInput = el(doc, 'textarea', 'mtj-textarea');
  noteInput.rows = 3;
  noteInput.maxLength = 4000;
  noteInput.placeholder = dict['ui.modal.moment.notePlaceholder'];
  noteInput.value = card?.note ?? '';

  extraGrid.append(
    makeField(dict['ui.modal.moment.fieldTag'], tagInput).wrap,
    makeField(dict['ui.modal.moment.fieldLeadDays'], leadInput).wrap,
    pinnedWrap,
    makeField(dict['ui.modal.moment.fieldNote'], noteInput, true).wrap,
  );
  details.append(extraGrid);
  form.append(details);

  const errorBox = el(doc, 'p', 'mtj-modal-error');
  errorBox.hidden = true;
  form.append(errorBox);

  const foot = el(doc, 'div', 'mtj-modal-foot');
  const cancelBtn = el(doc, 'button', 'mtj-btn soft', dict['ui.btn.cancel']);
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', close, { signal });
  const submitBtn = el(doc, 'button', 'mtj-btn primary', card ? dict['ui.modal.moment.submitEdit'] : dict['ui.modal.moment.submitAdd']);
  submitBtn.type = 'submit';
  foot.append(cancelBtn, submitBtn);
  form.append(foot);

  const syncKindVisibility = () => {
    for (const [k, btn] of kindButtons) btn.classList.toggle('active', k === currentCat);
    catHint.textContent = dict[`ui.modal.moment.cat.${currentCat}.hint`];
    titleLbl.textContent = currentCat === 'birthday' ? dict['ui.modal.moment.fieldNickname'] : dict['ui.modal.moment.fieldTitle'];
    titleInput.placeholder = dict[`ui.modal.moment.cat.${currentCat}.placeholder`];
    dateLbl.textContent = dict[`ui.modal.moment.cat.${currentCat}.dateLabel`];
    dateInput.required = currentCat !== 'birthday';
    dateWrap.hidden = currentCat === 'birthday';
    birthdayDateWrap.hidden = currentCat !== 'birthday';
    birthdayCalWrap.hidden = currentCat !== 'birthday';
    freqWrap.hidden = currentCat !== 'recurring';
    startWrap.hidden = currentCat !== 'event';
    endWrap.hidden = currentCat !== 'event';
    milestoneWrap.hidden = currentCat !== 'anniversary';
    dateWrap.classList.toggle('full', currentCat === 'countdown' || currentCat === 'anniversary');
    pinnedText.textContent = currentCat === 'anniversary'
      ? dict['ui.modal.moment.pinAnn']
      : dict['ui.modal.moment.pinNext'];
  };

  for (const [k, btn] of kindButtons) {
    btn.addEventListener('click', () => {
      currentCat = k;
      if (!card) {
        leadInput.value = k === 'countdown' ? '7, 3, 1, 0' : k === 'birthday' ? '7, 1, 0' : '0';
        if (k === 'birthday') selectedIcon = 'cake';
        else if (selectedIcon === 'cake') selectedIcon = '';
        syncStickerSelection();
      }
      syncKindVisibility();
    }, { signal });
  }
  syncKindVisibility();

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errorBox.hidden = true;
    submitBtn.disabled = true;
    try {
      const leadDays = leadInput.value.trim() === ''
        ? []
        : leadInput.value.split(/[,，]/).map((item) => {
          if (!/^\s*\d+\s*$/.test(item)) throw new Error(dict['ui.modal.moment.errLeadDays']);
          return Number(item);
        });
      const spec = MODAL_CATEGORIES.find((c) => c.id === currentCat) ?? MODAL_CATEGORIES[2];
      const storeKind = spec.storeKind;
      const rawTag = tagInput.value.trim();
      const finalTag = currentCat === 'birthday' && !rawTag ? dict['ui.modal.moment.defaultBirthdayTag'] : rawTag;
      const finalIcon: MomentSticker | null = selectedIcon
        ? selectedIcon
        : (currentCat === 'birthday' ? 'cake' : null);

      const payload: Record<string, unknown> = {
        title: titleInput.value.trim(),
        kind: storeKind,
        note: noteInput.value,
        tag: finalTag,
        icon: finalIcon,
        pinned: pinnedInput.checked,
        leadDays,
        isBirthday: currentCat === 'birthday',
      };

      if (currentCat === 'birthday') {
        const rawYear = birthYearInput.value.trim();
        let birthYear: number | null = null;
        if (rawYear !== '') {
          const parsedY = Number(rawYear);
          if (!Number.isInteger(parsedY) || parsedY < 1900 || parsedY > 2100) {
            throw new Error(dict['ui.modal.moment.errBirthYear']);
          }
          birthYear = parsedY;
        }
        const bMonth = Number(birthMonthSel.value);
        const bDay = Number(birthDaySel.value);
        payload.birthYear = birthYear;
        payload.milestoneDays = null;
        payload.frequency = birthdayCalSelect.value;
        if (birthdayCalSelect.value === 'lunar-yearly') {
          payload.lunar = {
            year: birthYear ?? Number(snapshot.today.slice(0, 4)),
            month: bMonth,
            day: bDay,
            leap: false,
          };
        } else {
          const refYear = birthYear ?? 2000;
          const maxD = new Date(Date.UTC(refYear, bMonth, 0)).getUTCDate();
          const pad2 = (n: number) => String(n).padStart(2, '0');
          payload.date = `${String(refYear).padStart(4, '0')}-${pad2(bMonth)}-${pad2(Math.min(bDay, maxD))}`;
          payload.lunar = null;
        }
      } else {
        payload.date = dateInput.value;
        payload.birthYear = null;
        if (storeKind === 'recurring') payload.frequency = freqSelect.value;
        if (storeKind === 'anniversary') {
          const rawMs = milestoneInput.value.trim();
          if (rawMs === '') {
            payload.milestoneDays = null;
          } else {
            payload.milestoneDays = rawMs.split(/[,，\s]+/).filter(Boolean).map((item) => {
              if (!/^\d+$/.test(item) || Number(item) < 1 || Number(item) > 36500) {
                throw new Error(dict['ui.modal.moment.errMilestones']);
              }
              return Number(item);
            });
          }
          payload.lunar = null;
        } else {
          payload.milestoneDays = null;
        }
      }

      if (storeKind === 'event') {
        payload.startTime = startTimeInput.value || null;
        payload.endTime = endTimeInput.value || null;
      } else if (card?.startTime) {
        payload.startTime = null;
        payload.endTime = null;
      }
      if (card) payload.id = card.id;
      await adapter.mutate(card ? 'moment_update' : 'moment_add', payload);
      if (adapter.signal.aborted) return;
      close();
      await onSaved();
      adapter.toast(card ? dict['ui.modal.moment.toastUpdated'] : dict['ui.modal.moment.toastAdded']);
    } catch (error) {
      errorBox.textContent = error instanceof Error ? error.message : String(error);
      errorBox.hidden = false;
    } finally {
      submitBtn.disabled = false;
    }
  }, { signal });

  body.append(form);
  titleInput.focus();
}

export function openTodoModal(
  container: HTMLElement,
  adapter: JournalAdapter,
  snapshot: JournalSnapshot,
  onSaved: () => Promise<void>,
  options: { todo?: Todo; fileTodo?: FileTodoEntry; linkedMomentId?: string; linkedCourseId?: string } = {},
) {
  const doc = container.ownerDocument;
  const dict = pickBrowserLocale(adapter.language, snapshot.localeOverlay);
  const todo = options.todo;
  const fileTodo = options.fileTodo;
  const isFile = Boolean(fileTodo);
  const heading = isFile
    ? dict['ui.modal.todo.titleFile']
    : todo
      ? dict['ui.modal.todo.titleEdit']
      : dict['ui.modal.todo.titleAdd'];
  const { body, close, signal } = openModalShell(container, adapter, heading, false, undefined, dict);
  const form = el(doc, 'form');
  const grid = el(doc, 'div', 'mtj-form-grid');

  const makeField = (label: string, control: HTMLElement, full = false) => {
    const wrap = el(doc, 'label', full ? 'mtj-field full' : 'mtj-field');
    wrap.append(el(doc, 'span', '', label), control);
    return wrap;
  };

  const titleInput = el(doc, 'input', 'mtj-input');
  titleInput.type = 'text';
  titleInput.required = !isFile;
  titleInput.maxLength = 240;
  titleInput.value = fileTodo?.title ?? todo?.title ?? '';
  titleInput.disabled = isFile;

  const dueInput = el(doc, 'input', 'mtj-input');
  dueInput.type = 'date';
  dueInput.value = fileTodo?.dueDate ?? todo?.dueDate ?? '';

  const prioSelect = el(doc, 'select', 'mtj-select');
  for (const k of PRIORITY_KEYS) {
    const opt = el(doc, 'option', '', dict[`ui.todo.priority.${k}`]);
    opt.value = k;
    prioSelect.append(opt);
  }
  prioSelect.value = fileTodo?.priority ?? todo?.priority ?? 'normal';

  const linkSelect = el(doc, 'select', 'mtj-select');
  const noneOpt = el(doc, 'option', '', dict['ui.modal.todo.noMoment']);
  noneOpt.value = '';
  linkSelect.append(noneOpt);
  for (const m of snapshot.moments.filter((c) => !c.archived)) {
    const opt = el(doc, 'option', '', m.title);
    opt.value = m.id;
    linkSelect.append(opt);
  }
  linkSelect.value = fileTodo?.linkedMomentId ?? todo?.linkedMomentId ?? options.linkedMomentId ?? '';

  const courseSelect = el(doc, 'select', 'mtj-select');
  const noCourseOpt = el(doc, 'option', '', dict['ui.modal.todo.noCourse']);
  noCourseOpt.value = '';
  courseSelect.append(noCourseOpt);
  for (const c of snapshot.timetable.courses.filter((x) => !x.archived)) {
    const opt = el(doc, 'option', '', c.title);
    opt.value = c.id;
    courseSelect.append(opt);
  }
  courseSelect.value = fileTodo?.linkedCourseId ?? todo?.linkedCourseId ?? options.linkedCourseId ?? '';

  const noteInput = el(doc, 'textarea', 'mtj-textarea');
  noteInput.rows = 3;
  noteInput.maxLength = 4000;
  noteInput.value = fileTodo?.detail ?? todo?.note ?? '';
  noteInput.disabled = isFile;

  const doneWrap = el(doc, 'label', 'mtj-check-line mtj-field full');
  const doneInput = el(doc, 'input');
  doneInput.type = 'checkbox';
  doneInput.checked = Boolean(fileTodo?.done ?? todo?.done ?? false);
  doneInput.disabled = Boolean(fileTodo && fileTodo.status === 'removed_from_file');
  doneWrap.append(doneInput, el(doc, 'span', '', dict['ui.modal.todo.fieldDone']));

  grid.append(
    makeField(isFile ? dict['ui.modal.todo.fieldFileTitle'] : dict['ui.modal.todo.fieldTitle'], titleInput, true),
    makeField(dict['ui.modal.todo.fieldPriority'], prioSelect),
    makeField(dict['ui.modal.todo.fieldDue'], dueInput),
    makeField(dict['ui.modal.todo.fieldMoment'], linkSelect),
    makeField(dict['ui.modal.todo.fieldCourse'], courseSelect),
    doneWrap,
  );
  if (!isFile) grid.append(makeField(dict['ui.modal.todo.fieldNote'], noteInput, true));
  form.append(grid);

  const repeatMaxMap: Record<TodoRepeatUnit, number> = { daily: 365, weekly: 52, monthly: 24 };
  let repeatUnitSelect: HTMLSelectElement | undefined;
  let repeatIntervalInput: HTMLInputElement | undefined;
  let repeatAnchorSelect: HTMLSelectElement | undefined;

  if (!isFile) {
    const repeatDetails = el(doc, 'details', 'mtj-details');
    if (todo?.repeat) repeatDetails.open = true;
    const repeatSummary = el(doc, 'summary', '', dict['ui.todo.repeat.summaryNone']);
    repeatDetails.append(repeatSummary);

    const repeatGrid = el(doc, 'div', 'mtj-form-grid');
    repeatUnitSelect = el(doc, 'select', 'mtj-select');
    const unitOptions: Array<{ value: '' | TodoRepeatUnit; label: string }> = [
      { value: '', label: dict['ui.todo.repeat.none'] },
      { value: 'daily', label: dict['ui.todo.repeat.daily'] },
      { value: 'weekly', label: dict['ui.todo.repeat.weekly'] },
      { value: 'monthly', label: dict['ui.todo.repeat.monthly'] },
    ];
    for (const u of unitOptions) {
      const opt = el(doc, 'option', '', u.label);
      opt.value = u.value;
      repeatUnitSelect.append(opt);
    }
    repeatUnitSelect.value = todo?.repeat?.unit ?? '';

    repeatIntervalInput = el(doc, 'input', 'mtj-input');
    repeatIntervalInput.type = 'number';
    repeatIntervalInput.min = '1';
    repeatIntervalInput.max = '90';
    repeatIntervalInput.step = '1';
    repeatIntervalInput.value = String(todo?.repeat?.interval ?? 1);

    repeatAnchorSelect = el(doc, 'select', 'mtj-select');
    const anchorOptions: Array<{ value: TodoRepeatAnchor; label: string }> = [
      { value: 'due', label: dict['ui.todo.repeat.anchorDue'] },
      { value: 'completed', label: dict['ui.todo.repeat.anchorCompleted'] },
    ];
    for (const a of anchorOptions) {
      const opt = el(doc, 'option', '', a.label);
      opt.value = a.value;
      repeatAnchorSelect.append(opt);
    }
    repeatAnchorSelect.value = todo?.repeat?.anchor ?? 'due';

    const intervalField = makeField(dict['ui.modal.todo.fieldRepeatInterval'], repeatIntervalInput);
    const anchorField = makeField(dict['ui.modal.todo.fieldRepeatAnchor'], repeatAnchorSelect, true);

    const syncRepeatFields = () => {
      const unit = repeatUnitSelect!.value as '' | TodoRepeatUnit;
      const active = Boolean(unit);
      intervalField.hidden = !active;
      anchorField.hidden = !active;
      doneWrap.hidden = active;
      if (active) {
        const max = repeatMaxMap[unit as TodoRepeatUnit];
        repeatIntervalInput!.max = String(max);
        const parsed = Number(repeatIntervalInput!.value);
        const safeInterval = Number.isInteger(parsed) && parsed >= 1 && parsed <= max ? parsed : 1;
        const freq = formatTodoRepeatLabel({ unit: unit as TodoRepeatUnit, interval: safeInterval }, dict);
        repeatSummary.textContent = fmtUi(dict['ui.todo.repeat.summarySet'], { freq });
      } else {
        repeatSummary.textContent = dict['ui.todo.repeat.summaryNone'];
      }
    };
    repeatUnitSelect.addEventListener('change', syncRepeatFields, { signal });
    repeatIntervalInput.addEventListener('input', syncRepeatFields, { signal });
    repeatAnchorSelect.addEventListener('change', syncRepeatFields, { signal });
    syncRepeatFields();

    repeatGrid.append(
      makeField(dict['ui.modal.todo.fieldRepeatUnit'], repeatUnitSelect),
      intervalField,
      anchorField,
    );
    repeatDetails.append(repeatGrid);
    form.append(repeatDetails);
  }

  const errorBox = el(doc, 'p', 'mtj-modal-error');
  errorBox.hidden = true;
  form.append(errorBox);

  const foot = el(doc, 'div', 'mtj-modal-foot');
  const cancelBtn = el(doc, 'button', 'mtj-btn soft', dict['ui.btn.cancel']);
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', close, { signal });
  const submitBtn = el(doc, 'button', 'mtj-btn primary', dict['ui.btn.save']);
  submitBtn.type = 'submit';
  foot.append(cancelBtn, submitBtn);
  form.append(foot);

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errorBox.hidden = true;
    submitBtn.disabled = true;
    try {
      const payload: Record<string, unknown> = {
        priority: prioSelect.value,
        dueDate: dueInput.value || null,
        linkedMomentId: linkSelect.value || null,
        linkedCourseId: courseSelect.value || null,
      };
      let fileToggleRes: { fileWritten?: boolean; fileNote?: string; fileNoteCode?: 'unconfigured' | 'not_found' } | undefined;
      const fileDoneChanged = Boolean(isFile && fileTodo && doneInput.checked !== fileTodo.done);
      if (isFile && fileTodo) {
        payload.id = fileTodo.id;
        payload.done = doneInput.checked;
        fileToggleRes = await adapter.mutate('todo_update', payload) as typeof fileToggleRes;
      } else {
        payload.title = titleInput.value.trim();
        payload.note = noteInput.value;
        const unit = (repeatUnitSelect?.value ?? '') as '' | TodoRepeatUnit;
        if (unit) {
          const max = repeatMaxMap[unit];
          const interval = Number(repeatIntervalInput?.value ?? '1');
          if (!Number.isInteger(interval) || interval < 1 || interval > max) {
            throw new Error(fmtUi(dict['ui.modal.todo.errRepeatInterval'], { max }));
          }
          payload.repeat = {
            unit,
            interval,
            anchor: (repeatAnchorSelect?.value === 'completed' ? 'completed' : 'due') as TodoRepeatAnchor,
          };
        } else {
          if (todo?.repeat) payload.repeat = null;
          payload.done = doneInput.checked;
        }
        if (todo) payload.id = todo.id;
        await adapter.mutate(todo ? 'todo_update' : 'todo_add', payload);
      }
      if (adapter.signal.aborted) return;
      close();
      await onSaved();
      if (fileDoneChanged) {
        if (fileToggleRes?.fileWritten) adapter.toast(dict['ui.todo.fileWrittenToast']);
        else if (fileToggleRes?.fileNoteCode === 'unconfigured') adapter.toast(dict['ui.todo.fileNoteUnconfigured']);
        else if (fileToggleRes?.fileNoteCode === 'not_found') adapter.toast(dict['ui.todo.fileNoteNotFound']);
        else if (fileToggleRes?.fileNote) adapter.toast(fileToggleRes.fileNote);
        else adapter.toast(doneInput.checked ? dict['ui.todo.fileCheckedToast'] : dict['ui.todo.fileReopenedToast']);
      } else {
        adapter.toast(dict['ui.modal.todo.savedToast']);
      }
    } catch (error) {
      errorBox.textContent = error instanceof Error ? error.message : String(error);
      errorBox.hidden = false;
    } finally {
      submitBtn.disabled = false;
    }
  }, { signal });

  body.append(form);
  if (!isFile) titleInput.focus();
}

function renderConflictCard(
  doc: Document,
  conflict: SyncConflict,
  adapter: JournalAdapter,
  dict: Record<string, string>,
  signal: AbortSignal,
  onResolved: () => Promise<void>,
): HTMLElement {
  const card = el(doc, 'div', 'mtj-conflict-card');
  const head = el(doc, 'div', 'mtj-row-wrap');
  head.append(
    el(doc, 'strong', '', conflict.local.title),
    el(doc, 'span', 'mtj-pill amber', conflict.kind === 'remote_delete'
      ? dict['ui.conflict.remoteDeletedBadge']
      : dict['ui.conflict.bothEditedBadge']),
  );
  const cols = el(doc, 'div', 'mtj-conflict-cols');

  const localTitle = localizeConflictLocalTitle(conflict.local.title, dict);
  const localBox = el(doc, 'div', 'mtj-conflict-side');
  localBox.append(
    el(doc, 'div', '', fmtUi(dict['ui.conflict.localLabel'], { title: localTitle })),
    el(doc, 'div', 'mtj-mini-item-meta', conflict.local.date + (conflict.local.startTime ? ' ' + conflict.local.startTime : '')),
  );
  if (conflict.local.note) localBox.append(el(doc, 'div', 'mtj-mini-item-meta', conflict.local.note.slice(0, 80)));

  const remoteBox = el(doc, 'div', 'mtj-conflict-side');
  if (conflict.remote) {
    remoteBox.append(
      el(doc, 'div', '', fmtUi(dict['ui.conflict.remoteLabel'], { title: conflict.remote.title })),
      el(doc, 'div', 'mtj-mini-item-meta', conflict.remote.date + (conflict.remote.startTime ? ' ' + conflict.remote.startTime : '')),
    );
    if (conflict.remote.note) remoteBox.append(el(doc, 'div', 'mtj-mini-item-meta', conflict.remote.note.slice(0, 80)));
  } else {
    remoteBox.append(el(doc, 'div', '', dict['ui.conflict.remoteDeleted']));
  }
  cols.append(localBox, remoteBox);

  const actions = el(doc, 'div', 'mtj-row-wrap');
  const mkChoice = (label: string, choice: 'keep_local' | 'keep_remote' | 'keep_both', cls = 'mtj-btn sm') => {
    const btn = el(doc, 'button', cls, label);
    btn.type = 'button';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await adapter.resolveConflict(conflict.id, choice);
        if (adapter.signal.aborted) return;
        adapter.toast(dict['ui.conflict.resolvedToast']);
        await onResolved();
      } catch (err) {
        adapter.toast(err instanceof Error ? err.message : String(err), 'bad');
        btn.disabled = false;
      }
    }, { signal });
    return btn;
  };
  actions.append(
    mkChoice(dict['ui.conflict.keepLocal'], 'keep_local', 'mtj-btn sm primary'),
    mkChoice(conflict.kind === 'remote_delete' ? dict['ui.conflict.syncDelete'] : dict['ui.conflict.keepRemote'], 'keep_remote'),
  );
  if (conflict.kind === 'edit') actions.append(mkChoice(dict['ui.conflict.keepBoth'], 'keep_both'));

  card.append(head, cols, actions);
  return card;
}

export type SyncDrawerTab = 'connect' | 'appearance' | 'sync';

export function openSyncDrawer(
  container: HTMLElement,
  adapter: JournalAdapter,
  getSnapshot: () => JournalSnapshot,
  onReload: (opts?: { reloadCalendar?: boolean; skipRender?: boolean }) => Promise<void>,
  onStartCoverFraming?: (initialPos?: CoverPosition) => void,
  initialTab?: SyncDrawerTab,
) {
  const doc = container.ownerDocument;
  const getDict = () => pickBrowserLocale(adapter.language, getSnapshot().localeOverlay);
  const initDict = getDict();
  const initSnap = getSnapshot();
  let activeDrawerTab: SyncDrawerTab = initialTab ?? (initSnap.conflicts.length > 0 ? 'sync' : 'connect');

  const { modal, body, close, signal } = openModalShell(
    container,
    adapter,
    initDict['ui.sync.title'],
    true,
    undefined,
    initDict,
  );

  let fontCatalogState: FontCatalogResponse | null = null;
  let fontCatalogFetching = false;
  let fontBusy = false;

  const preserveScroll = (fn: () => void) => {
    const prevTop = modal.scrollTop;
    fn();
    modal.scrollTop = prevTop;
  };

  const makeSlot = () => {
    const host = el(doc, 'section', 'mtj-sync-block');
    let ctrl = new AbortController();
    signal.addEventListener('abort', () => ctrl.abort(), { once: true });
    const resetSignal = () => {
      ctrl.abort();
      ctrl = new AbortController();
      return ctrl.signal;
    };
    const setBusy = (busy: boolean) => {
      host.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('button, input, select').forEach((node) => {
        node.disabled = busy;
      });
    };
    return { host, resetSignal, setBusy };
  };

  // Persistent slots grouped into 3 clean tabs so users never scroll through 6 stacked essays
  const conflictsSlot = makeSlot();
  conflictsSlot.host.hidden = true;
  conflictsSlot.host.classList.add('mtj-sync-conflict-slot');

  const tabBar = el(doc, 'div', 'mtj-drawer-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map<SyncDrawerTab, HTMLButtonElement>();

  const connectPane = el(doc, 'div', 'mtj-sync-stack');
  const appearancePane = el(doc, 'div', 'mtj-sync-stack');
  const syncPane = el(doc, 'div', 'mtj-sync-stack');
  const panes: Record<SyncDrawerTab, HTMLDivElement> = {
    connect: connectPane,
    appearance: appearancePane,
    sync: syncPane,
  };

  const syncTabVis = () => {
    for (const [id, btn] of tabButtons) {
      const on = id === activeDrawerTab;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', String(on));
    }
    for (const [id, pane] of Object.entries(panes) as Array<[SyncDrawerTab, HTMLDivElement]>) {
      pane.hidden = id !== activeDrawerTab;
    }
  };

  for (const id of ['connect', 'appearance', 'sync'] as const) {
    const btn = el(doc, 'button', 'mtj-drawer-tab', initDict[`ui.sync.tab.${id}`]);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.addEventListener('click', () => {
      if (activeDrawerTab === id) return;
      activeDrawerTab = id;
      syncTabVis();
    }, { signal });
    tabButtons.set(id, btn);
    tabBar.append(btn);
  }

  const accessSlot = makeSlot();
  const coverSlot = adapter.admin ? makeSlot() : null;
  const fontSlot = makeSlot();
  const mdSlot = makeSlot();
  const holSlot = makeSlot();
  const davSlot = makeSlot();

  connectPane.append(accessSlot.host, mdSlot.host);
  if (coverSlot) appearancePane.append(coverSlot.host);
  appearancePane.append(fontSlot.host);
  syncPane.append(davSlot.host, holSlot.host);

  body.append(conflictsSlot.host, tabBar, connectPane, appearancePane, syncPane);
  syncTabVis();

  // 1. Sync Conflicts
  const renderConflictsSection = () => {
    if (signal.aborted) return;
    const snap = getSnapshot();
    const dict = getDict();
    const s = conflictsSlot.resetSignal();
    preserveScroll(() => {
      if (!snap.conflicts.length) {
        conflictsSlot.host.hidden = true;
        conflictsSlot.host.replaceChildren();
        return;
      }
      conflictsSlot.host.hidden = false;
      const frag = doc.createDocumentFragment();
      const h = el(doc, 'h4');
      h.append(
        el(doc, 'span', '', dict['ui.conflict.drawerTitle']),
        el(doc, 'span', 'mtj-pill amber', fmtUi(dict['ui.todo.countPill'], { count: snap.conflicts.length })),
      );
      frag.append(h, el(doc, 'p', 'mtj-sync-desc', dict['ui.conflict.drawerDesc']));
      for (const cf of snap.conflicts) {
        frag.append(renderConflictCard(doc, cf, adapter, dict, s, async () => {
          await onReload({ reloadCalendar: true });
          renderConflictsSection();
          renderCaldavSection();
        }));
      }
      conflictsSlot.host.replaceChildren(frag);
    });
  };

  // 2. Phone QR Access & .ics feeds
  const mountAccessSection = () => {
    const dict = getDict();
    const s = accessSlot.resetSignal();
    if (adapter.admin) {
      accessSlot.host.append(el(doc, 'h4', '', dict['ui.sync.access.title']));
      const accessDesc = el(doc, 'p', 'mtj-sync-desc', dict['ui.sync.access.loading']);
      const qrBox = el(doc, 'div', 'mtj-qr-box');
      accessSlot.host.append(accessDesc, qrBox);

      const paintAccess = (info: AccessInfo) => {
        if (signal.aborted) return;
        const d = getDict();
        preserveScroll(() => {
          const frag = doc.createDocumentFragment();
          accessDesc.textContent = info.error || (info.url
            ? info.lan
              ? d['ui.sync.access.lanDesc']
              : d['ui.sync.access.localDesc']
            : d['ui.sync.access.stoppedDesc']);
          if (info.qr) {
            const img = el(doc, 'img', 'mtj-qr-img');
            img.src = info.qr;
            img.alt = d['ui.sync.access.qrAlt'];
            frag.append(img);
          }
          const right = el(doc, 'div', 'mtj-row-wrap');
          if (info.url) {
            const openLink = el(doc, 'a', 'mtj-btn primary sm');
            openLink.href = info.url;
            openLink.target = '_blank';
            openLink.rel = 'noopener noreferrer';
            openLink.append(svgIcon(doc, 'external', 13), el(doc, 'span', '', d['ui.sync.access.openWindow']));
            const copyUrl = el(doc, 'button', 'mtj-btn sm soft');
            copyUrl.type = 'button';
            copyUrl.append(svgIcon(doc, 'copy', 13), el(doc, 'span', '', d['ui.sync.access.copyUrl']));
            copyUrl.addEventListener('click', () => void adapter.copyText(info.url!, d['ui.sync.access.copyUrlOk']), { signal: s });
            right.append(openLink, copyUrl);
          }
          if (info.ics) {
            const copyIcs = el(doc, 'button', 'mtj-btn sm soft');
            copyIcs.type = 'button';
            copyIcs.append(svgIcon(doc, 'copy', 13), el(doc, 'span', '', d['ui.sync.access.copyIcs']));
            copyIcs.addEventListener('click', () => void adapter.copyText(info.ics!, d['ui.sync.access.copyIcsOk']), { signal: s });
            right.append(copyIcs);
          }
          if (info.timetableIcs) {
            const copyTtIcs = el(doc, 'button', 'mtj-btn sm soft');
            copyTtIcs.type = 'button';
            copyTtIcs.append(svgIcon(doc, 'copy', 13), el(doc, 'span', '', d['ui.sync.access.copyTtIcs']));
            copyTtIcs.addEventListener('click', () => void adapter.copyText(info.timetableIcs!, d['ui.sync.access.copyTtIcsOk']), { signal: s });
            right.append(copyTtIcs);
          }
          for (const extra of info.urls ?? []) {
            const btn = el(doc, 'button', 'mtj-btn sm soft');
            btn.type = 'button';
            btn.append(svgIcon(doc, 'copy', 13), el(doc, 'span', '', fmtUi(d['ui.sync.access.copyExtra'], { host: new URL(extra).hostname })));
            btn.addEventListener('click', () => void adapter.copyText(extra, d['ui.sync.access.copyExtraOk']), { signal: s });
            right.append(btn);
          }
          if (info.token) {
            const resetBtn = el(doc, 'button', 'mtj-btn sm danger', d['ui.sync.access.resetToken']);
            resetBtn.type = 'button';
            resetBtn.addEventListener('click', async () => {
              if (!await adapter.confirm(d['ui.sync.access.resetTitle'], d['ui.sync.access.resetBody'], true)) return;
              paintAccess(await adapter.admin!.resetToken());
              adapter.toast(d['ui.sync.access.resetOk']);
            }, { signal: s });
            right.append(resetBtn);
          }
          frag.append(right);
          qrBox.replaceChildren(frag);
        });
      };

      void adapter.admin.getAccess().then(paintAccess).catch((e) => {
        if (!signal.aborted) accessDesc.textContent = e instanceof Error ? e.message : String(e);
      });
    } else {
      const langParam = `&lang=${encodeURIComponent(adapter.language)}`;
      accessSlot.host.append(
        el(doc, 'h4', '', dict['ui.sync.access.mobileTitle']),
        el(doc, 'p', 'mtj-sync-desc', dict['ui.sync.access.mobileDesc']),
      );
      const row = el(doc, 'div', 'mtj-row-wrap');
      const dl = el(doc, 'a', 'mtj-btn sm primary');
      dl.href = `/calendar.ics?download=1${langParam}`;
      dl.append(svgIcon(doc, 'download', 13), el(doc, 'span', '', dict['ui.sync.access.dlAll']));
      const dlTt = el(doc, 'a', 'mtj-btn sm soft');
      dlTt.href = `/timetable.ics?download=1${langParam}`;
      dlTt.append(svgIcon(doc, 'download', 13), el(doc, 'span', '', dict['ui.sync.access.dlTt']));
      row.append(dl, dlTt);
      accessSlot.host.append(row);
    }
  };

  // 2.5 Host Admin: Custom Journal Cover Image Slot
  const renderCoverSection = () => {
    if (!coverSlot || !adapter.admin || signal.aborted) return;
    const snap = getSnapshot();
    const dict = getDict();
    const s = coverSlot.resetSignal();
    preserveScroll(() => {
      const frag = doc.createDocumentFragment();
      const covHead = el(doc, 'h4');
      covHead.append(
        el(doc, 'span', '', dict['ui.sync.cover.title']),
        el(doc, 'span', snap.cover?.hasCustom ? 'mtj-pill sage' : 'mtj-pill', snap.cover?.hasCustom ? dict['ui.sync.cover.pillCustom'] : dict['ui.sync.cover.pillDefault']),
      );
      const covDesc = el(doc, 'p', 'mtj-sync-desc', snap.cover?.hasCustom
        ? fmtUi(dict['ui.sync.cover.descCustom'], { path: snap.cover.path })
        : dict['ui.sync.cover.descDefault']);
      const covRow = el(doc, 'div', 'mtj-row-wrap');
      const pickCovBtn = el(doc, 'button', 'mtj-btn sm primary', snap.cover?.hasCustom ? dict['ui.sync.cover.changeBtn'] : dict['ui.sync.cover.pickBtn']);
      pickCovBtn.type = 'button';
      pickCovBtn.addEventListener('click', async () => {
        const picked = await adapter.admin!.pickCoverImage();
        if (!picked) return;
        coverSlot.setBusy(true);
        try {
          const resetPos: CoverPosition = { x: 50, y: 50, zoom: 1 };
          await adapter.admin!.saveCoverImageConfig(picked);
          await adapter.admin!.saveCoverPosition(resetPos);
          await onReload({ reloadCalendar: false });
          if (onStartCoverFraming) {
            close();
            onStartCoverFraming(resetPos);
            adapter.toast(dict['ui.sync.cover.importedToast']);
          } else {
            renderCoverSection();
            adapter.toast(dict['ui.sync.cover.updatedToast']);
          }
        } catch (e) {
          coverSlot.setBusy(false);
          adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
        }
      }, { signal: s });
      covRow.append(pickCovBtn);
      if (snap.cover?.hasCustom) {
        if (onStartCoverFraming) {
          const frameBtn = el(doc, 'button', 'mtj-btn sm', dict['ui.sync.cover.frameBtn']);
          frameBtn.type = 'button';
          frameBtn.addEventListener('click', () => {
            close();
            onStartCoverFraming();
          }, { signal: s });
          covRow.append(frameBtn);
        }
        const clearCovBtn = el(doc, 'button', 'mtj-btn sm danger', dict['ui.cover.clear']);
        clearCovBtn.type = 'button';
        clearCovBtn.addEventListener('click', async () => {
          coverSlot.setBusy(true);
          try {
            await adapter.admin!.clearCoverImage();
            await onReload({ reloadCalendar: false });
            renderCoverSection();
            adapter.toast(dict['ui.cover.clearedToast']);
          } catch (e) {
            coverSlot.setBusy(false);
            adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
          }
        }, { signal: s });
        covRow.append(clearCovBtn);
      }
      frag.append(covHead, covDesc, covRow);
      coverSlot.host.replaceChildren(frag);
    });
  };

  // 2.6 Font, Global Font Scale & Timetable Gridlines
  const renderFontSection = () => {
    if (signal.aborted) return;
    const snap = getSnapshot();
    const dict = getDict();
    const f = snap.font;
    const currentScale = typeof f?.scale === 'number' && Number.isFinite(f.scale)
      ? Math.round(Math.min(1.3, Math.max(0.85, f.scale)) * 100) / 100
      : 1;
    const pct = Math.round(currentScale * 100);
    const gridOn = snap.uiPrefs?.timetableGridLines !== false;
    const s = fontSlot.resetSignal();
    preserveScroll(() => {
      const frag = doc.createDocumentFragment();
      const fontHead = el(doc, 'h4');
      const pillText = !f?.enabled
        ? fmtUi(dict['ui.sync.font.pillDefault'], { pct })
        : f.ready
          ? fmtUi(dict['ui.sync.font.pillActive'], { label: f.activeLabel || dict['ui.sync.font.customFallback'], pct })
          : fmtUi(dict['ui.sync.font.pillPending'], { pct });
      const pillCls = !f?.enabled ? 'mtj-pill' : f.ready ? 'mtj-pill sage' : 'mtj-pill amber';
      fontHead.append(
        el(doc, 'span', '', dict['ui.sync.font.title']),
        el(doc, 'span', pillCls, pillText),
      );
      const fontDesc = el(doc, 'p', 'mtj-sync-desc', dict['ui.sync.font.desc']);
      frag.append(fontHead, fontDesc);

      if (adapter.admin && f) {
        const controls = el(doc, 'div', 'mtj-font-controls');

        const scaleRow = el(doc, 'div', 'mtj-scale-row');
        scaleRow.append(el(doc, 'span', 'mtj-scale-label', dict['ui.sync.font.scaleLabel']));

        const stepper = el(doc, 'div', 'mtj-scale-stepper');
        const applyScale = async (nextScale: number) => {
          const clamped = Math.round(Math.min(1.3, Math.max(0.85, nextScale)) * 100) / 100;
          if (Math.abs(clamped - currentScale) < 0.001 || fontBusy) return;
          container.style.setProperty('--mtj-scale', String(clamped));
          fontBusy = true;
          try {
            await adapter.admin!.applyFontConfig({ scale: clamped });
            await onReload({ skipRender: true });
          } catch (e) {
            container.style.setProperty('--mtj-scale', String(currentScale));
            adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
          } finally {
            fontBusy = false;
            renderFontSection();
          }
        };

        const decBtn = el(doc, 'button', 'mtj-btn sm soft mtj-scale-btn', 'A−');
        decBtn.type = 'button';
        decBtn.title = dict['ui.sync.font.decTip'];
        decBtn.disabled = fontBusy || currentScale <= 0.851;
        decBtn.addEventListener('click', () => void applyScale(currentScale - 0.05), { signal: s });

        const scaleReadout = el(doc, 'span', 'mtj-scale-val', `${pct}%`);

        const incBtn = el(doc, 'button', 'mtj-btn sm soft mtj-scale-btn', 'A+');
        incBtn.type = 'button';
        incBtn.title = dict['ui.sync.font.incTip'];
        incBtn.disabled = fontBusy || currentScale >= 1.299;
        incBtn.addEventListener('click', () => void applyScale(currentScale + 0.05), { signal: s });

        stepper.append(decBtn, scaleReadout, incBtn);
        scaleRow.append(stepper);

        const presetRow = el(doc, 'div', 'mtj-row-wrap');
        for (const [val, key] of [
          [0.9, 'ui.sync.font.preset90'],
          [1, 'ui.sync.font.preset100'],
          [1.15, 'ui.sync.font.preset115'],
          [1.25, 'ui.sync.font.preset125'],
        ] as const) {
          const chip = el(doc, 'button', Math.abs(currentScale - val) < 0.01 ? 'mtj-chip active' : 'mtj-chip', dict[key]);
          chip.type = 'button';
          chip.disabled = fontBusy;
          chip.addEventListener('click', () => void applyScale(val), { signal: s });
          presetRow.append(chip);
        }

        const gridLabel = el(doc, 'label', 'mtj-check-line');
        const gridBox = el(doc, 'input');
        gridBox.type = 'checkbox';
        gridBox.checked = gridOn;
        gridBox.disabled = fontBusy;
        gridLabel.append(gridBox, el(doc, 'span', '', dict['ui.sync.font.gridLabel']));
        gridBox.addEventListener('change', async () => {
          const want = gridBox.checked;
          container.dataset.mtjTtGrid = want ? 'on' : 'off';
          fontBusy = true;
          try {
            await adapter.admin!.saveUiPrefs({ timetableGridLines: want });
            await onReload({ skipRender: true });
          } catch (e) {
            container.dataset.mtjTtGrid = gridOn ? 'on' : 'off';
            adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
          } finally {
            fontBusy = false;
            renderFontSection();
          }
        }, { signal: s });

        controls.append(scaleRow, presetRow, gridLabel);

        const toggleRow = el(doc, 'div', 'mtj-row-wrap mtj-font-toggle-row');
        const enableLabel = el(doc, 'label', 'mtj-check-line');
        const enableBox = el(doc, 'input');
        enableBox.type = 'checkbox';
        enableBox.checked = f.enabled;
        enableBox.disabled = fontBusy;
        enableLabel.append(enableBox, el(doc, 'span', '', dict['ui.sync.font.enableLabel']));
        enableBox.addEventListener('change', async () => {
          const wantOn = enableBox.checked;
          fontBusy = true;
          fontSlot.setBusy(true);
          try {
            if (wantOn && f.source === 'r2') {
              adapter.toast(dict['ui.sync.font.preparingToast']);
            }
            const res = await adapter.admin!.applyFontConfig({ enabled: wantOn, scope: 'all' });
            if (signal.aborted) return;
            if (wantOn && f.source === 'r2') {
              fontCatalogState = await adapter.admin!.getFontCatalog(false).catch(() => fontCatalogState);
            }
            await onReload({ skipRender: true });
            adapter.toast(
              res.warning || (wantOn
                ? fmtUi(dict['ui.sync.font.enabledToast'], { label: res.font.activeLabel || dict['ui.sync.font.journalFallback'] })
                : dict['ui.sync.font.disabledToast']),
              res.warning ? 'bad' : 'ok',
            );
          } catch (e) {
            adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
          } finally {
            fontBusy = false;
            renderFontSection();
          }
        }, { signal: s });
        toggleRow.append(enableLabel);
        controls.append(toggleRow);

        if (f.enabled) {
        const srcRow = el(doc, 'div', 'mtj-row-wrap');
        for (const [src, key] of [['r2', 'ui.sync.font.srcR2'], ['local', 'ui.sync.font.srcLocal']] as const) {
          const btn = el(doc, 'button', f.source === src ? 'mtj-chip active' : 'mtj-chip', dict[key]);
          btn.type = 'button';
          btn.disabled = fontBusy;
          btn.addEventListener('click', async () => {
            if (f.source === src || fontBusy) return;
            fontBusy = true;
            fontSlot.setBusy(true);
            try {
              const res = await adapter.admin!.applyFontConfig({ source: src, scope: 'all' });
              await onReload({ skipRender: true });
              if (res.warning) adapter.toast(res.warning, 'bad');
            } catch (e) {
              adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
            } finally {
              fontBusy = false;
              renderFontSection();
            }
          }, { signal: s });
          srcRow.append(btn);
        }
        controls.append(srcRow);

        if (f.source === 'r2') {
          if (!fontCatalogState && !fontCatalogFetching) {
            fontCatalogFetching = true;
            void adapter.admin.getFontCatalog(false).then((res) => {
              fontCatalogFetching = false;
              if (!signal.aborted && res.catalog && !fontCatalogState) {
                fontCatalogState = res;
                renderFontSection();
              }
            }).catch(() => {
              fontCatalogFetching = false;
            });
          }

          const catalog = fontCatalogState?.catalog ?? null;
          const cachedSet = new Set(fontCatalogState?.cachedShas ?? []);
          const r2Row = el(doc, 'div', 'mtj-row-wrap');

          if (catalog && catalog.fonts.length) {
            const sel = el(doc, 'select', 'mtj-select mtj-font-select');
            for (const entry of catalog.fonts) {
              const mb = (entry.bytes / (1024 * 1024)).toFixed(1);
              const tag = cachedSet.has(entry.sha256) ? dict['ui.sync.font.cachedTag'] : '';
              const opt = el(doc, 'option', '', fmtUi(dict['ui.sync.font.optionLabel'], { label: entry.label, mb, tag }));
              opt.value = entry.id;
              sel.append(opt);
            }
            const currentId = f.r2FontId && catalog.fonts.some((x) => x.id === f.r2FontId)
              ? f.r2FontId
              : (catalog.fonts.find((x) => /wenkai/i.test(x.id + x.name))?.id ?? catalog.defaultFontId);
            sel.value = currentId;
            sel.disabled = fontBusy;

            const applyBtn = el(doc, 'button', 'mtj-btn sm primary', dict['ui.sync.font.downloadApply']);
            applyBtn.type = 'button';
            applyBtn.disabled = fontBusy;
            const syncApplyLabel = () => {
              const picked = catalog.fonts.find((x) => x.id === sel.value);
              applyBtn.textContent = picked && cachedSet.has(picked.sha256)
                ? dict['ui.sync.font.enableThis']
                : dict['ui.sync.font.downloadApply'];
            };
            syncApplyLabel();
            sel.addEventListener('change', syncApplyLabel, { signal: s });

            applyBtn.addEventListener('click', async () => {
              if (fontBusy) return;
              fontBusy = true;
              const picked = catalog.fonts.find((x) => x.id === sel.value);
              applyBtn.textContent = picked && cachedSet.has(picked.sha256)
                ? dict['ui.sync.font.switching']
                : dict['ui.sync.font.downloading'];
              fontSlot.setBusy(true);
              try {
                if (picked && !cachedSet.has(picked.sha256)) {
                  adapter.toast(fmtUi(dict['ui.sync.font.downloadingToast'], { label: picked.label }));
                }
                const res = await adapter.admin!.applyFontConfig({ enabled: true, source: 'r2', scope: 'all', r2FontId: sel.value });
                if (signal.aborted) return;
                fontCatalogState = await adapter.admin!.getFontCatalog(false).catch(() => fontCatalogState);
                await onReload({ skipRender: true });
                adapter.toast(fmtUi(dict['ui.sync.font.appliedToast'], { label: res.font.activeLabel || picked?.label || '' }));
              } catch (e) {
                adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
              } finally {
                fontBusy = false;
                renderFontSection();
              }
            }, { signal: s });
            r2Row.append(sel, applyBtn);
          }

          const loadCatBtn = el(doc, 'button', catalog ? 'mtj-btn sm soft' : 'mtj-btn sm primary',
            catalog ? dict['ui.sync.font.refreshCatalog'] : dict['ui.sync.font.loadCatalog']);
          loadCatBtn.type = 'button';
          loadCatBtn.disabled = fontBusy;
          loadCatBtn.addEventListener('click', async () => {
            if (fontBusy) return;
            fontBusy = true;
            loadCatBtn.textContent = dict['ui.sync.font.loadingCatalog'];
            fontSlot.setBusy(true);
            try {
              fontCatalogState = await adapter.admin!.getFontCatalog(true);
              adapter.toast(fmtUi(dict['ui.sync.font.catalogLoadedToast'], { count: fontCatalogState.catalog?.fonts.length ?? 0 }));
            } catch (e) {
              adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
            } finally {
              fontBusy = false;
              renderFontSection();
            }
          }, { signal: s });
          r2Row.append(loadCatBtn);

          if (f.cachedCount > 0) {
            const mb = (f.cachedBytes / (1024 * 1024)).toFixed(1);
            const clearCacheBtn = el(doc, 'button', 'mtj-btn sm danger', fmtUi(dict['ui.sync.font.clearCacheBtn'], { count: f.cachedCount, mb }));
            clearCacheBtn.type = 'button';
            clearCacheBtn.disabled = fontBusy;
            clearCacheBtn.addEventListener('click', async () => {
              if (fontBusy) return;
              if (!await adapter.confirm(dict['ui.sync.font.clearCacheTitle'], dict['ui.sync.font.clearCacheBody'])) return;
              fontBusy = true;
              fontSlot.setBusy(true);
              try {
                const res = await adapter.admin!.clearFontCache();
                fontCatalogState = null;
                await onReload({ skipRender: true });
                adapter.toast(fmtUi(dict['ui.sync.font.clearCacheToast'], { count: res.cleared }));
              } catch (e) {
                adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
              } finally {
                fontBusy = false;
                renderFontSection();
              }
            }, { signal: s });
            r2Row.append(clearCacheBtn);
          }
          controls.append(r2Row);

          if (f.licenseUrl || f.sourceUrl) {
            const metaLine = el(doc, 'p', 'mtj-font-meta');
            metaLine.append(el(doc, 'span', '', fmtUi(dict['ui.sync.font.licensePrefix'], { license: f.license || 'OFL-1.1' })));
            if (f.licenseUrl) {
              const a = el(doc, 'a', '', dict['ui.sync.font.viewLicense']);
              a.href = f.licenseUrl;
              a.target = '_blank';
              a.rel = 'noopener noreferrer';
              metaLine.append(a);
            }
            if (f.sourceUrl) {
              metaLine.append(el(doc, 'span', '', ' · '));
              const srcA = el(doc, 'a', '', dict['ui.sync.font.upstreamHome']);
              srcA.href = f.sourceUrl;
              srcA.target = '_blank';
              srcA.rel = 'noopener noreferrer';
              metaLine.append(srcA);
            }
            controls.append(metaLine);
          }
        } else {
          const localInfo = el(doc, 'p', 'mtj-font-meta',
            f.localPath
              ? fmtUi(dict['ui.sync.font.localPathInfo'], { path: f.localPath })
              : f.localDropInName
                ? fmtUi(dict['ui.sync.font.dropInInfo'], { name: f.localDropInName })
                : dict['ui.sync.font.localHint']);
          const locRow = el(doc, 'div', 'mtj-row-wrap');
          const pickFontBtn = el(doc, 'button', 'mtj-btn sm primary', f.localPath ? dict['ui.sync.font.changeLocalBtn'] : dict['ui.sync.font.pickLocalBtn']);
          pickFontBtn.type = 'button';
          pickFontBtn.disabled = fontBusy;
          pickFontBtn.addEventListener('click', async () => {
            if (fontBusy) return;
            const picked = await adapter.admin!.pickFontFile();
            if (!picked) return;
            fontBusy = true;
            fontSlot.setBusy(true);
            try {
              const res = await adapter.admin!.applyFontConfig({ enabled: true, source: 'local', scope: 'all', localPath: picked });
              await onReload({ skipRender: true });
              adapter.toast(
                res.warning || fmtUi(dict['ui.sync.font.localAppliedToast'], { label: res.font.activeLabel }),
                res.warning ? 'bad' : 'ok',
              );
            } catch (e) {
              adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
            } finally {
              fontBusy = false;
              renderFontSection();
            }
          }, { signal: s });
          locRow.append(pickFontBtn);

          if (f.localPath) {
            const resetLocBtn = el(doc, 'button', 'mtj-btn sm soft', dict['ui.sync.font.clearLocalBtn']);
            resetLocBtn.type = 'button';
            resetLocBtn.disabled = fontBusy;
            resetLocBtn.addEventListener('click', async () => {
              if (fontBusy) return;
              fontBusy = true;
              fontSlot.setBusy(true);
              try {
                await adapter.admin!.applyFontConfig({ localPath: '' });
                await onReload({ skipRender: true });
                adapter.toast(dict['ui.sync.font.clearLocalToast']);
              } catch (e) {
                adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
              } finally {
                fontBusy = false;
                renderFontSection();
              }
            }, { signal: s });
            locRow.append(resetLocBtn);
          }
          controls.append(localInfo, locRow);
        }
        }

        frag.append(controls);
      } else if (f) {
        const fontStatus = f.enabled && f.ready
          ? fmtUi(dict['ui.sync.font.mobileSynced'], { label: f.activeLabel })
          : dict['ui.sync.font.mobileDefault'];
        const mobLine = el(doc, 'p', 'mtj-font-meta', fmtUi(dict['ui.sync.font.mobileMeta'], {
          fontStatus,
          pct,
          gridState: gridOn ? dict['ui.sync.font.gridOn'] : dict['ui.sync.font.gridOff'],
        }));
        frag.append(mobLine);
      }
      fontSlot.host.replaceChildren(frag);
    });
  };

  // 3. Linked todo.md status
  const renderTodoFileSection = () => {
    if (signal.aborted) return;
    const snap = getSnapshot();
    const dict = getDict();
    const s = mdSlot.resetSignal();
    preserveScroll(() => {
      const frag = doc.createDocumentFragment();
      const mdHead = el(doc, 'h4');
      mdHead.append(
        el(doc, 'span', '', dict['ui.sync.md.title']),
        el(
          doc,
          'span',
          snap.todoFile.readable ? 'mtj-pill sage' : 'mtj-pill',
          snap.todoFile.configured
            ? (snap.todoFile.readable ? dict['ui.sync.md.pillConnected'] : dict['ui.sync.md.pillPending'])
            : dict['ui.sync.md.pillUnlinked'],
        ),
      );
      const mdDesc = el(doc, 'p', 'mtj-sync-desc', snap.todoFile.configured
        ? fmtUi(dict['ui.sync.md.descConfigured'], {
          path: snap.todoFile.path,
          active: snap.todoFile.activeCount,
          traces: snap.todoFile.traceCount,
          mode: snap.todoFile.writeBack ? dict['ui.sync.md.modeWriteBack'] : dict['ui.sync.md.modeReadOnly'],
          error: snap.todoFile.error ? fmtUi(dict['ui.sync.md.errorSuffix'], { error: snap.todoFile.error }) : '',
        })
        : dict['ui.sync.md.descUnconfigured']);
      frag.append(mdHead, mdDesc);

      if (adapter.admin) {
        const mdRow = el(doc, 'div', 'mtj-row-wrap');
        const pickBtn = el(doc, 'button', 'mtj-btn sm primary', snap.todoFile.configured ? dict['ui.sync.md.changeBtn'] : dict['ui.sync.md.pickBtn']);
        pickBtn.type = 'button';
        pickBtn.addEventListener('click', async () => {
          const picked = await adapter.admin!.pickTodoFile();
          if (!picked) return;
          mdSlot.setBusy(true);
          try {
            await adapter.admin!.saveTodoFileConfig({ path: picked });
            await adapter.admin!.syncTodoFileNow();
            await onReload({ reloadCalendar: true });
            renderTodoFileSection();
            adapter.toast(dict['ui.sync.md.linkedToast']);
          } catch (e) {
            mdSlot.setBusy(false);
            adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
          }
        }, { signal: s });
        mdRow.append(pickBtn);

        if (snap.todoFile.configured) {
          const syncFileBtn = el(doc, 'button', 'mtj-btn sm', dict['ui.sync.md.reloadBtn']);
          syncFileBtn.type = 'button';
          syncFileBtn.addEventListener('click', async () => {
            mdSlot.setBusy(true);
            try {
              await adapter.admin!.syncTodoFileNow();
              await onReload({ reloadCalendar: true });
              renderTodoFileSection();
              adapter.toast(dict['ui.sync.md.reloadedToast']);
            } catch (e) {
              mdSlot.setBusy(false);
              adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
            }
          }, { signal: s });
          const writeToggle = el(doc, 'button', 'mtj-btn sm soft', snap.todoFile.writeBack ? dict['ui.sync.md.toReadOnlyBtn'] : dict['ui.sync.md.toWriteBackBtn']);
          writeToggle.type = 'button';
          writeToggle.addEventListener('click', async () => {
            const next = !snap.todoFile.writeBack;
            if (next && !await adapter.confirm(dict['ui.sync.md.writeBackTitle'], dict['ui.sync.md.writeBackBody'])) return;
            mdSlot.setBusy(true);
            try {
              await adapter.admin!.saveTodoFileConfig({ writeBack: next });
              await onReload({ skipRender: true });
              renderTodoFileSection();
              adapter.toast(next ? dict['ui.sync.md.writeBackOnToast'] : dict['ui.sync.md.writeBackOffToast']);
            } catch (e) {
              mdSlot.setBusy(false);
              adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
            }
          }, { signal: s });
          const unlinkBtn = el(doc, 'button', 'mtj-btn sm danger', dict['ui.sync.md.unlinkBtn']);
          unlinkBtn.type = 'button';
          unlinkBtn.addEventListener('click', async () => {
            mdSlot.setBusy(true);
            try {
              await adapter.admin!.saveTodoFileConfig({ path: '' });
              await onReload({ reloadCalendar: false });
              renderTodoFileSection();
              adapter.toast(dict['ui.sync.md.unlinkedToast']);
            } catch (e) {
              mdSlot.setBusy(false);
              adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
            }
          }, { signal: s });
          mdRow.append(syncFileBtn, writeToggle, unlinkBtn);
        }
        frag.append(mdRow);
      }
      mdSlot.host.replaceChildren(frag);
    });
  };

  // 4. Statutory Holidays Cache
  const renderHolidaysSection = () => {
    if (signal.aborted) return;
    const snap = getSnapshot();
    const dict = getDict();
    const s = holSlot.resetSignal();
    preserveScroll(() => {
      const frag = doc.createDocumentFragment();
      const holHead = el(doc, 'h4');
      holHead.append(
        el(doc, 'span', '', dict['ui.sync.hol.title']),
        el(
          doc,
          'span',
          snap.holidays.loadedYears.length ? 'mtj-pill sage' : 'mtj-pill',
          snap.holidays.loadedYears.length
            ? fmtUi(dict['ui.sync.hol.pillCached'], { years: snap.holidays.loadedYears.join(dict['ui.cal.listSep']) })
            : dict['ui.sync.hol.pillOffline'],
        ),
      );
      const holDesc = el(
        doc,
        'p',
        'mtj-sync-desc',
        (snap.holidays.enabled ? dict['ui.sync.hol.descOnline'] : dict['ui.sync.hol.descOffline']) +
        (snap.holidays.error ? fmtUi(dict['ui.sync.hol.errorSuffix'], { error: snap.holidays.error }) : ''),
      );
      const holRow = el(doc, 'div', 'mtj-row-wrap');
      const refreshHolBtn = el(doc, 'button', 'mtj-btn sm', dict['ui.sync.hol.refreshBtn']);
      refreshHolBtn.type = 'button';
      refreshHolBtn.addEventListener('click', async () => {
        refreshHolBtn.disabled = true;
        refreshHolBtn.textContent = dict['ui.sync.hol.refreshing'];
        try {
          await adapter.refreshHolidays();
          await onReload({ reloadCalendar: true });
          renderHolidaysSection();
          adapter.toast(dict['ui.sync.hol.refreshedToast']);
        } catch (e) {
          refreshHolBtn.disabled = false;
          refreshHolBtn.textContent = dict['ui.sync.hol.refreshBtn'];
          adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
        }
      }, { signal: s });
      holRow.append(refreshHolBtn);
      frag.append(holHead, holDesc, holRow);
      holSlot.host.replaceChildren(frag);
    });
  };

  // 5. CalDAV Calendar Sync
  const renderCaldavSection = () => {
    if (signal.aborted) return;
    const snap = getSnapshot();
    const dict = getDict();
    const s = davSlot.resetSignal();
    preserveScroll(() => {
      const frag = doc.createDocumentFragment();
      const policy = snap.caldavPolicy ?? {
        direction: 'push_only' as const,
        allowRemoteDelete: false,
        allowLocalDelete: false,
      };
      const dirShortLabel = (dir: 'push_only' | 'pull_only' | 'two_way') => dict[`ui.sync.dav.dir.${dir}`];
      const davModeLabel: Record<string, string> = {
        local: dict['ui.sync.dav.mode.local'],
        synced: fmtUi(dict['ui.sync.dav.mode.synced'], { dir: dirShortLabel(policy.direction) }),
        syncing: dict['ui.sync.dav.mode.syncing'],
        'pending-sync': dict['ui.sync.dav.mode.pending'],
        conflict: dict['ui.sync.dav.mode.conflict'],
      };
      const davHead = el(doc, 'h4');
      davHead.append(
        el(doc, 'span', '', dict['ui.sync.dav.title']),
        el(
          doc,
          'span',
          snap.sync.mode === 'synced' ? 'mtj-pill sage' : snap.sync.mode === 'conflict' ? 'mtj-pill amber' : 'mtj-pill',
          davModeLabel[snap.sync.mode] ?? snap.sync.mode,
        ),
      );
      const davSummaryText = snap.caldavSummary?.serverUrl
        ? fmtUi(dict['ui.sync.dav.serverSummary'], {
          server: snap.caldavSummary.serverUrl,
          user: snap.caldavSummary.username || dict['ui.sync.dav.unset'],
        })
        : dict['ui.sync.dav.defaultSummary'];
      frag.append(
        davHead,
        el(doc, 'p', 'mtj-sync-desc', davSummaryText + (snap.sync.error ? fmtUi(dict['ui.sync.md.errorSuffix'], { error: snap.sync.error }) : '')),
      );

      const davControls = el(doc, 'div', 'mtj-row-wrap');
      const syncBtnLabel = dict[`ui.sync.dav.btn.${policy.direction}`];
      const syncNowBtn = el(doc, 'button', 'mtj-btn sm primary', syncBtnLabel);
      syncNowBtn.type = 'button';
      syncNowBtn.addEventListener('click', async () => {
        syncNowBtn.disabled = true;
        syncNowBtn.textContent = dict['ui.sync.dav.mode.syncing'];
        try {
          const res = await adapter.syncNow();
          await onReload({ reloadCalendar: true });
          renderConflictsSection();
          renderCaldavSection();
          if (res.pulled !== undefined) {
            const dirTag = res.direction ? dirShortLabel(res.direction) + ' · ' : '';
            adapter.toast(fmtUi(dict['ui.sync.dav.syncResultToast'], {
              dirTag,
              pulled: res.pulled,
              pushed: res.pushed ?? 0,
              conflicts: res.conflicts ?? 0,
            }));
          } else {
            adapter.toast(res.message || dict['ui.sync.dav.syncDoneToast']);
          }
        } catch (e) {
          syncNowBtn.disabled = false;
          syncNowBtn.textContent = syncBtnLabel;
          adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
        }
      }, { signal: s });
      davControls.append(syncNowBtn);

      if (adapter.admin) {
        const dirWrap = el(doc, 'div', 'mtj-font-controls');
        const dirRow = el(doc, 'div', 'mtj-row-wrap');
        for (const dir of ['push_only', 'pull_only', 'two_way'] as const) {
          const b = el(doc, 'button', policy.direction === dir ? 'mtj-chip active' : 'mtj-chip', dict[`ui.sync.dav.dirChip.${dir}`]);
          b.type = 'button';
          b.addEventListener('click', async () => {
            if (policy.direction === dir) return;
            if (dir === 'two_way') {
              const ok = await adapter.confirm(dict['ui.sync.dav.twoWayTitle'], dict['ui.sync.dav.twoWayBody']);
              if (!ok) return;
            }
            davSlot.setBusy(true);
            try {
              await adapter.admin!.saveCaldavPolicy({ direction: dir });
              await onReload({ skipRender: true });
              renderCaldavSection();
              adapter.toast(fmtUi(dict['ui.sync.dav.dirChangedToast'], { dir: dirShortLabel(dir) }));
            } catch (e) {
              davSlot.setBusy(false);
              adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
            }
          }, { signal: s });
          dirRow.append(b);
        }
        dirWrap.append(dirRow, el(doc, 'p', 'mtj-font-meta', dict[`ui.sync.dav.hint.${policy.direction}`]));

        const adv = el(doc, 'details', 'mtj-details mtj-dav-advanced');
        if (!snap.caldavConfigured) adv.open = true;
        adv.append(el(doc, 'summary', '', dict['ui.sync.dav.advanced']));
        const advBody = el(doc, 'div', 'mtj-font-controls');

        const lockRow = el(doc, 'div', 'mtj-row-wrap');
        if (policy.direction !== 'pull_only') {
          const remDelLbl = el(doc, 'label', 'mtj-check-line');
          const remDelBox = el(doc, 'input');
          remDelBox.type = 'checkbox';
          remDelBox.checked = policy.allowRemoteDelete;
          remDelLbl.append(remDelBox, el(doc, 'span', '', dict['ui.sync.dav.allowRemoteDel']));
          remDelBox.addEventListener('change', async () => {
            const want = remDelBox.checked;
            if (want && !await adapter.confirm(dict['ui.sync.dav.allowRemoteDelTitle'], dict['ui.sync.dav.allowRemoteDelBody'], true)) {
              remDelBox.checked = false;
              return;
            }
            davSlot.setBusy(true);
            try {
              await adapter.admin!.saveCaldavPolicy({ allowRemoteDelete: want });
              await onReload({ skipRender: true });
              renderCaldavSection();
              adapter.toast(want ? dict['ui.sync.dav.remoteDelOnToast'] : dict['ui.sync.dav.remoteDelOffToast']);
            } catch (e) {
              davSlot.setBusy(false);
              remDelBox.checked = !want;
              adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
            }
          }, { signal: s });
          lockRow.append(remDelLbl);
        }
        if (policy.direction !== 'push_only') {
          const locDelLbl = el(doc, 'label', 'mtj-check-line');
          const locDelBox = el(doc, 'input');
          locDelBox.type = 'checkbox';
          locDelBox.checked = policy.allowLocalDelete;
          locDelLbl.append(locDelBox, el(doc, 'span', '', dict['ui.sync.dav.allowLocalDel']));
          locDelBox.addEventListener('change', async () => {
            const want = locDelBox.checked;
            if (want && !await adapter.confirm(dict['ui.sync.dav.allowLocalDelTitle'], dict['ui.sync.dav.allowLocalDelBody'], true)) {
              locDelBox.checked = false;
              return;
            }
            davSlot.setBusy(true);
            try {
              await adapter.admin!.saveCaldavPolicy({ allowLocalDelete: want });
              await onReload({ skipRender: true });
              renderCaldavSection();
              adapter.toast(want ? dict['ui.sync.dav.localDelOnToast'] : dict['ui.sync.dav.localDelOffToast']);
            } catch (e) {
              davSlot.setBusy(false);
              locDelBox.checked = !want;
              adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
            }
          }, { signal: s });
          lockRow.append(locDelLbl);
        }
        advBody.append(lockRow);

        const pwdRow = el(doc, 'div', 'mtj-row-wrap');
        const pwdInput = el(doc, 'input', 'mtj-input');
        pwdInput.type = 'password';
        pwdInput.autocomplete = 'off';
        pwdInput.placeholder = dict['ui.sync.dav.pwdPlaceholder'];
        pwdInput.style.flex = '1';
        pwdInput.style.minWidth = '180px';
        const savePwdBtn = el(doc, 'button', 'mtj-btn sm soft', dict['ui.sync.dav.savePwdBtn']);
        savePwdBtn.type = 'button';
        savePwdBtn.addEventListener('click', async () => {
          savePwdBtn.disabled = true;
          try {
            await adapter.admin!.saveCaldavPassword(pwdInput.value);
            pwdInput.value = '';
            adapter.toast(dict['ui.sync.dav.savePwdToast']);
          } catch (e) {
            adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
          } finally {
            savePwdBtn.disabled = false;
          }
        }, { signal: s });
        const calPickerWrap = el(doc, 'div', 'mtj-row-wrap');
        const testBtn = el(doc, 'button', 'mtj-btn sm soft', dict['ui.sync.dav.testBtn']);
        testBtn.type = 'button';
        testBtn.addEventListener('click', async () => {
          testBtn.disabled = true;
          try {
            const { calendars } = await adapter.admin!.testCaldav();
            calPickerWrap.replaceChildren();
            if (!calendars.length) {
              calPickerWrap.append(el(doc, 'span', 'mtj-mini-item-meta', dict['ui.sync.dav.noCalendars']));
              return;
            }
            const sel = el(doc, 'select', 'mtj-select');
            sel.style.flex = '1';
            for (const c of calendars) {
              const o = el(doc, 'option', '', c.name);
              o.value = c.url;
              sel.append(o);
            }
            const pickCalBtn = el(doc, 'button', 'mtj-btn sm primary', dict['ui.sync.dav.saveCalBtn']);
            pickCalBtn.type = 'button';
            pickCalBtn.addEventListener('click', async () => {
              await adapter.admin!.selectCalendar(sel.value);
              adapter.toast(dict['ui.sync.dav.saveCalToast']);
            }, { signal: s });
            calPickerWrap.append(sel, pickCalBtn);
          } catch (e) {
            adapter.toast(e instanceof Error ? e.message : String(e), 'bad');
          } finally {
            testBtn.disabled = false;
          }
        }, { signal: s });
        davControls.append(testBtn);
        pwdRow.append(pwdInput, savePwdBtn);
        advBody.append(pwdRow, calPickerWrap);
        adv.append(advBody);

        frag.append(dirWrap, davControls, adv);
      } else {
        frag.append(davControls);
      }
      davSlot.host.replaceChildren(frag);
    });
  };

  renderConflictsSection();
  mountAccessSection();
  renderCoverSection();
  renderFontSection();
  renderTodoFileSection();
  renderHolidaysSection();
  renderCaldavSection();
}
