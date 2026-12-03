<p align="center">
  <img src="https://readme.sqnori.com/hero/keepsake-journal.webp" width="176" alt="Keepsake Journal cortico-world-keepsake-journal" />
</p>

<h1 align="center">Keepsake Journal · cortico-world-keepsake-journal</h1>

<p align="center">
  A <strong>companion shared calendar, university timetable, and todo journal World extension</strong> for Cortico / Coopanion: keeps anniversaries, birthdays, discrete-week class schedules, local <code>todo.md</code> traces, and mobile QR access in one lightweight notebook—feeding Coo lean objective facts while giving you inline cover framing, adaptive font scaling, and 34 offline duotone vector stamps.
</p>

<p align="center">
  <a href="./README.md">简体中文</a> ｜ English
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/badge?label=Cortico&amp;value=World%20API%20v6&amp;tone=lavender&amp;mode=dark" />
    <img src="https://readme.sqnori.com/svg/badge?label=Cortico&amp;value=World%20API%20v6&amp;tone=lavender&amp;mode=light" alt="Cortico World API v6" />
  </picture>
  <a href="https://www.npmjs.com/package/cortico-world-keepsake-journal">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/npm/cortico-world-keepsake-journal?mode=dark" />
      <img src="https://readme.sqnori.com/svg/npm/cortico-world-keepsake-journal?mode=light" alt="npm version" />
    </picture>
  </a>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/badge?label=License&amp;value=MIT&amp;tone=sky&amp;mode=dark" />
    <img src="https://readme.sqnori.com/svg/badge?label=License&amp;value=MIT&amp;tone=sky&amp;mode=light" alt="License MIT" />
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/badge?label=Node&amp;value=%3E%3D22&amp;tone=mint&amp;mode=dark" />
    <img src="https://readme.sqnori.com/svg/badge?label=Node&amp;value=%3E%3D22&amp;tone=mint&amp;mode=light" alt="Node >= 22" />
  </picture>
</p>

> **Cortico Layer & Tags**: `kind = "world"` · `api = 6` · Tags: `companion`, `sensitive-data`, `experimental` (public companion extension; declares `sensitive-data` because compact schedule/todo summaries are included with model calls)
>
> **Related Docs**: [Changelog](CHANGELOG.md) ｜ [Assets & Art Licenses](ASSETS_LICENSE.md) ｜ [Self-Description Manifest](describe.json)

---

<!-- UNNORI-GALLERY:START -->
<p align="center">
  <img src="https://img.sqnori.com/readme/screenshots/keepsake-journal/01-cover-en.webp" width="840" alt="Keepsake Journal Cover" />
</p>
<!-- UNNORI-GALLERY:END -->

## ✨ Highlights

- **Shared Calendar, Birthdays & Milestones**: Built-in offline Gregorian/lunar dates, 24 solar terms, and common festivals, plus automatic yearly caching of statutory holidays and adjusted workdays. Calendar cells show category-deduplicated duotone SVG marks (34 bundled MIT Phosphor Icons). Supports 5 record categories (Birthday / Anniversary / Countdown / Recurring / Event), 10 stationery stickers, opt-in custom milestone days, dynamic age calculation for birthdays with birth years, and an exact 2-decimal elapsed-life switcher (days / weeks / months / years).
- **Adapter-Free University Timetable**: Full semester tracking (Week-1 Monday validation), one-tap summer/winter bell schedule profiles, discrete week arrays (`"1-16"`, `"1-16单"`, `"2-16双"`, `"1-3,5,8,11"` for irregular lab weeks), custom absolute start/end times, and non-destructive **single-day overrides** (cancel / whole-day cancel / room or time change / extra session / holiday weekday swap). Send a timetable screenshot, PDF, or spreadsheet to Coo for one-shot compact bulk import.
- **Todos & Read-Only Todo File Traces**: Attach journal todos to keepsake cards or courses for automatic progress bars, or link an external `todo.md` file (parses date sections, indented sub-bullet details, and `HH:mm` times). **Read-only by default** (UI checks record local traces and notify Coo without touching your file), with optional opt-in in-place `- [x]` write-back that never deletes lines; removed lines automatically move to Traces without sync conflicts.
- **Inline Cover Framing, Adaptive Layout & Full Bilingual UI**: Blends cleanly with Cortico's light/dark modes and accent color, shipping complete Simplified Chinese & English UI localization (plus external `locales/<lang>.json` override support). Pick a cover photo to drag & zoom (`100%–250%`) **directly inside the top banner**—or clear it in one click. Includes content-height-adaptive scroll containers for day items & keepsake cards, bounded global font scaling (`85%–130%`), optional timetable gridlines, and an off-by-default journal font switcher (on-demand SHA-256 verified OFL-1.1 cloud catalog or local `assets/font.woff2`).
- **Mobile LAN QR Access & Safe CalDAV Sync**: Mobile web view uses a 32-byte random token with `HttpOnly; SameSite=Strict` cookies plus read-only `/calendar.ics` and `/timetable.ics` feeds. CalDAV is off by default and defaults to **one-way push (`push_only`)** with both remote and local delete locks off; two-way mode pauses on concurrent edits for 3-way conflict resolution.

---

## 🚀 30-Second Quick Start

1. **Install from Extension Market (Recommended)**: In Cortico / Coopanion WebUI, open **World extensions → Extension market**, search for **`cortico-world-keepsake-journal`**, install, restart the host, and enable **Keepsake Journal**.
2. **Install from Local Directory**: Clone the repository, run verification, and install the local directory from **World extensions → Extension market**:

```bash
pnpm install
pnpm run verify
```

Once enabled, open **Keepsake Journal** from the left rail. To allow phone QR access over your LAN, set `bindAddress` to `0.0.0.0` and restart the World (or set `port` to `0` to disable the standalone HTTP server completely).

---

## 📖 How It Works

### 1. Shared Calendar, Inline Cover Framing & Optional Fonts

> <img src="https://img.sqnori.com/stickers/Nori_peek.webp" width="58" align="left" alt="Nori peeking" />
> <strong>Zero Token Overhead for Visual Polish</strong>: Custom covers, all 34 bundled Phosphor duotone stamps, interactive wax-seal postmarks, margin whispers, and optional fonts live strictly in the WebUI—never injected into prompts or tool receipts.<br clear="left" />

- **Drag, Zoom & One-Click Clear on the Banner**: Choosing a cover image (or clicking **Adjust**) activates inline 1:1 pointer dragging and scroll/slider zooming right on the top strip; saving persists `{ x, y, zoom }` hot and syncs to the mobile view automatically, while **Clear cover** resets to the default paper gradient anytime.
- **Adaptive Scroll, Scale & Optional Fonts**: Selected-day items and keepsake cards expand cleanly when concise and automatically engage smooth internal scrolling once their rendered content grows tall. In **Sync & Appearance → Font, Scale & Timetable**, tune global font scale (`85%–130%`, `5%` step) and toggle ruled timetable gridlines; optional handwriting/WenKai fonts stay disabled with zero network calls until opted in.

<p align="center">
  <a href="https://img.sqnori.com/readme/screenshots/keepsake-journal/02-shot-2.webp">
    <img src="https://img.sqnori.com/readme/screenshots/keepsake-journal/02-shot-2.webp" width="740" alt="Keepsake Journal light-theme Chinese calendar and keepsake cards view" />
  </a>
  <br />
  <sub>Light theme · Chinese UI: inline cover banner with framing controls, wax-seal anniversary &amp; countdown cards, lunar/solar-term/statutory-holiday calendar with duotone stamps, and adaptive-scroll day &amp; keepsake lists (click for full size)</sub>
</p>

### 2. Compact Timetable Import & Single-Day Overrides

- **Verify Before Writing**: `kj_timetable_write(action="upsert")` checks for a confirmed Week-1 Monday date, course weeks, and bell schedule before persisting—refusing to guess missing school details. Its `compact` multi-line format cuts full-semester output tokens by ~80%.
- **12-Tone Clash-Free Palette & Overrides**: Golden-angle color selection combined with adjacent-slot clash avoidance keeps packed schedules readable; switch summer/winter or campus bell profiles in one tap, glance at no-early-class pills, and keep temporary cancellations, extra sessions, room changes, and holiday swaps non-destructively in `overrides`.

<p align="center">
  <a href="https://img.sqnori.com/readme/screenshots/keepsake-journal/03-shot-3.webp">
    <img src="https://img.sqnori.com/readme/screenshots/keepsake-journal/03-shot-3.webp" width="740" alt="Keepsake Journal dark-theme Chinese university timetable and single-day override view" />
  </a>
  <br />
  <sub>Dark theme · Chinese UI: host-adaptive dark timetable grid, week &amp; bell-profile switchers, no-early-class whisper pills, and single-day extra-session override strip (click for full size)</sub>
</p>

### 3. `todo.md` Trace Linking, Full Bilingual UI & CalDAV Guardrails

- **Non-Destructive `todo.md`**: Reads external markdown checklists read-only by default so Git working trees stay clean; enabling opt-in `- [x]` write-back only marks lines in place on human UI clicks and never deletes rows.
- **3 Sync Directions + Dual Delete Locks**: Choose `push_only` (default, never touches existing phone events), `pull_only` (100% read-only on phone calendars), or `two_way` (with conflict snapshots). `detached` link tracking prevents single-side deletions from resurrecting zombie events.
- **Full Chinese / English UI & Custom Locales**: Follows Cortico's UI language automatically across calendar labels, lunar/solar-term captions, timetable controls, todo filters, and `.ics` exports—and supports external overrides under `<dataDir>/keepsake-journal/locales/<lang>.json`.

<p align="center">
  <a href="https://img.sqnori.com/readme/screenshots/keepsake-journal/04-shot-4.webp">
    <img src="https://img.sqnori.com/readme/screenshots/keepsake-journal/04-shot-4.webp" width="760" alt="Keepsake Journal light-theme English todos and read-only todo.md trace view" />
  </a>
  <br />
  <sub>Light theme · English UI: complete English localization, quick-add bar, status filters, and linked local <code>todo.md</code> items with read-only trace indicators (click for full size)</sub>
</p>

---

## 🛡️ Privacy, Network & Security Boundaries

> <img src="https://img.sqnori.com/stickers/Nori_plead.webp" width="58" align="left" alt="Nori gentle reminder" />
> <strong>Transparent Data & Network Scope</strong>: Journal records, courses, and caches stay locally under `<dataDir>/keepsake-journal/`. CalDAV passwords live only in deployment `.env` (`CORTICO_KEEPSAKE_JOURNAL_CALDAV_PASSWORD`) and are never exposed to the cleartext LAN server.<br clear="left" />

| Data / Network Path | Default | Boundary & Privacy Behavior |
| :--- | :---: | :--- |
| Local journal & timetable store | On (Local) | Stored in `<dataDir>/keepsake-journal/store.json`; clearable from Cortico storage management without touching user `locales/` |
| Environment prompt (`ENV_PROMPT`) | On | Injects concise local date, upcoming countdowns/milestones, high-priority/today todos, and today's classes (~205-token template) with model calls |
| Statutory holiday JSON cache | **On by default** | Fetches yearly public JSON from `fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/{year}.json` (GitHub fallback) after `start()`; sends zero user data, falls back offline gracefully, and disables cleanly via `holidays.enabled = false` |
| Cloud OFL-1.1 font catalog | **Off by default** | Zero network traffic while disabled; when enabled, fetches `fontsforletters.sqnori.com/catalog.json` (customizable URL or offline `assets/font.woff2`), verifies SHA-256, and caches locally |
| Mobile LAN HTTP & `.ics` | `127.0.0.1` only | Exposed on LAN only if `bindAddress = "0.0.0.0"`; protected by 32-byte random token + `HttpOnly; SameSite=Strict` cookie; disable anytime via `port = 0` |
| CalDAV calendar sync | **Off by default** | Connects only to your configured CalDAV server; defaults to `push_only` with remote/local delete locks off |

---

## 🧩 Cortico Contract, Tags & Philosophy

> <img src="https://img.sqnori.com/stickers/Nori_idea.webp" width="58" align="left" alt="Nori lightbulb" />
> <strong>Strict Layer Separation & Lean Receipts</strong>: Operates strictly as a World extension—never reads Bot Memory, never hardcodes a Persona, and strips UI/zero-default noise in <code>src/receipt.ts</code> so tool calls stay fast and token-efficient.<br clear="left" />

- **Contract & Self-Description**: `cortico.kind = "world"`, `cortico.api = 6`, backed by [describe.json](describe.json) declaring 8 lean read/write-separated tools (1,995 est. tokens total), 3 events, and 1 `envPrompt`; passes `pnpm check:extension` end to end.
- **Tags Rationale**:
  - `companion`: Shared daily calendar, timetable, and keepsake journal.
  - `sensitive-data`: Declared honestly because user-authored schedule/todo summaries accompany model calls.
  - `experimental`: Active `0.3.x` iteration while gathering broader deployment feedback.
  - All 3 events (`keepsake_journal.reminder`, `keepsake_journal.panel_change`, `keepsake_journal.caldav_synced`) use `origin: "external"` for external-event framing.
- **Philosophy Alignment**:
  - **Future-Oriented Design**: 8 cohesive, read/write-separated `kj_*` tools over clean data models with a ~205-token `ENV_PROMPT.md` and zero scripted conversational flows.
  - **Minimal Prior Intervention**: Only mechanical data-integrity preconditions (such as missing Week-1 Monday date on bulk timetable import) fail early with explicit upfront disclosure.
  - **Honest Epistemology**: Empty queries return `{ status: "empty" }`, failures return `{ text, failed: true }`, and removed external todos become explicit traces rather than fabricated state.

---

## ⚙️ Configuration

All settings live under `worlds.keepsake-journal.*` (✅ = hot-reloaded without restarting the World):

| Key | Default | Hot | Description |
| :--- | :--- | :---: | :--- |
| `port` | `17820` | No | Standalone mobile HTTP & `.ics` port (`0` disables the server) |
| `bindAddress` | `"127.0.0.1"` | No | Set `"0.0.0.0"` to expose mobile QR & `.ics` feeds on your LAN |
| `reminderTime` | `"08:30"` | ✅ | Daily local 24-hour `HH:mm` reminder trigger time |
| `notifyOnPanelChange` | `true` | ✅ | Send batched objective events after WebUI edits |
| `panelChangePolicy` | `"high"` | ✅ | `"high"` notifies new cards & high-priority todos; `"all"` notifies every edit |
| `todoFilePath` / `todoFileWriteBack` | `""` / `false` | ✅ | Linked `todo.md` path and opt-in in-place `- [x]` write-back |
| `coverImagePath` / `coverPosition.*` | `""` / `50, 50, 1` | ✅ | Custom cover image path and inline banner framing (`x/y: 0–100`, `zoom: 1–2.5`) |
| `font.enabled` / `font.scale` | `false` / `1` | ✅ | Optional journal font switch and bounded global font scale (`0.85–1.30`) |
| `timetableGridLines` | `true` | ✅ | Show ruled timetable gridlines (off = borderless floating cards) |
| `holidays.enabled` | `true` | ✅ | Fetch & cache yearly statutory holiday JSON (offline lunar/solar terms always work) |
| `caldav.enabled` / `caldav.direction` | `false` / `"push_only"` | Enable: No / Policy: ✅ | CalDAV toggle, direction (`push_only` / `pull_only` / `two_way`), and dual delete locks |

---

## 🧰 Tools, Events & Local Verification

<details>
<summary>📋 View all 8 tools, 3 events, and local verification commands</summary>

### Exposed Tools (8 · Read/Write Separated)

| Tool | Access | Purpose |
| :--- | :---: | :--- |
| `kj_moment_list` | Read | Paginate keepsake cards by kind, date range, or keyword with linked todo progress |
| `kj_moment_write` | Write | Add, update, or delete countdown, anniversary, birthday, recurring, or event cards |
| `kj_todo_list` | Read | Filter journal todos, `todo.md` entries, or traces by card/course |
| `kj_todo_write` | Write | Add, update, toggle (including `md-*`), or delete todos |
| `kj_timetable_get` | Read | Query today, specific date, full week (with overrides), courses, or single course detail |
| `kj_timetable_write` | Write | Configure term schedules (`term`), bulk upsert courses (`upsert`, compact preferred), or delete a course (`delete`) |
| `kj_timetable_override` | Write | Manage single-day overrides (`upsert` / `delete`: cancel, modify, extra session, or holiday weekday swap) |
| `kj_sync_now` | Read/Act | Run CalDAV sync under the active direction policy and report conflicts |

### Emitted Events (3, all `origin: "external"`)

| Event Type | Trigger | When Emitted |
| :--- | :---: | :--- |
| `keepsake_journal.reminder` | `flush` | A card reaches a reminder lead day, custom milestone, or event day |
| `keepsake_journal.panel_change` | `debounce` | Cards, todos, linked `todo.md` entries, or timetable overrides change in the UI |
| `keepsake_journal.caldav_synced` | `debounce` | CalDAV sync pulls remote additions, edits, or deletions |

### Local Verification

```bash
pnpm run verify
pnpm describe:extension <absolute-path-to-this-package>
pnpm check:extension <absolute-path-to-this-package>
```

</details>

<!-- 1. Adaptive four-pointed star divider -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/divider?mode=dark" />
    <img src="https://readme.sqnori.com/svg/divider?mode=light" alt="divider" width="100%" />
  </picture>
</p>

<!-- 2. Unnori Suite (synced automatically by `pnpm run sync:suite`) -->
<details>
<summary>✨ Unnori's Cortico Extension Suite</summary>

<!-- UNNORI-SUITE-EN:START -->
| Category | Extension | Marketplace Package | Overview | Links |
| :--- | :--- | :--- | :--- | :---: |
| Companion | Message in a Bottle | `cortico-world-bottle` | Seaside bottle-letter & short-note mailbox with your companion | [GitHub](https://github.com/Unnori/cortico-world-bottle-client) / [npm](https://www.npmjs.com/package/cortico-world-bottle) |
| Companion | **Keepsake Journal** | `cortico-world-keepsake-journal` | Shared calendar, university timetable, anniversaries, todo.md traces & CalDAV sync | **[You are here]** |
| Game | Dancing Line | `cortico-world-dancingline` | Reversible Steam companion & bilingual bubble overlay | [GitHub](https://github.com/Unnori/cortico-world-dancingline) / [npm](https://www.npmjs.com/package/cortico-world-dancingline) |
| Game | Steam Companion | `cortico-world-steam` | Steam presence, stats & gaming companion World | [GitHub](https://github.com/Unnori/cortico-world-steam) / [npm](https://www.npmjs.com/package/cortico-world-steam) |
| Game | PEAK Companion | `cortico-world-peak` | In-game PEAK climbing & rescue companion Mod (WIP) | WIP |
| Messaging | WeChat ClawBot | `cortico-world-wechat-claw` | WeChat desktop observation & message bridge | [GitHub](https://github.com/Unnori/cortico-world-wechat-claw) / [npm](https://www.npmjs.com/package/cortico-world-wechat-claw) |
| Messaging | WeCom | `cortico-world-wecom` | Bidirectional WeCom app & service messaging World | [GitHub](https://github.com/Unnori/cortico-world-wecom) / [npm](https://www.npmjs.com/package/cortico-world-wecom) |
| Tools | Office | `cortico-world-office` | Document & workspace collaboration boundary World | [GitHub](https://github.com/Unnori/cortico-world-office) / [npm](https://www.npmjs.com/package/cortico-world-office) |
| Tools | OpenCode Quota | `cortico-world-opencode-quota` | Usage & quota status diagnostics panel | [GitHub](https://github.com/Unnori/cortico-world-opencode-quota) / [npm](https://www.npmjs.com/package/cortico-world-opencode-quota) |
| Provider | Gemini Gateway | `cortico-provider-gemini-gateway` | Lightweight multi-mode Gemini API gateway | [GitHub](https://github.com/Unnori/cortico-provider-gemini-gateway) / [npm](https://www.npmjs.com/package/cortico-provider-gemini-gateway) |
| Provider | OpenCode Provider | `cortico-provider-opencode` | OpenCode-compatible model endpoint provider | [GitHub](https://github.com/Unnori/cortico-provider-opencode) / [npm](https://www.npmjs.com/package/cortico-provider-opencode) |
<!-- UNNORI-SUITE-EN:END -->

</details>

<!-- 3. Dedicated English studio note card -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/note/@keepsake-journal?mode=dark&amp;lang=en" />
    <img src="https://readme.sqnori.com/note/@keepsake-journal?mode=light&amp;lang=en" alt="Studio Note" />
  </picture>
</p>

<!-- 4. Custom OC visit counter -->
<p align="center">
  <img src="https://counter.sqnori.com/@Unnori.cortico-world-keepsake-journal?length=5&amp;height=112&amp;gap=2&amp;hd=1" alt="Visits" />
</p>

<!-- 5. Collapsible tip jar -->
<details>
<summary>☕ Buy the Cats a Milk Tea (WeChat Tip &amp; Message)</summary>

<p align="center">
  <em>"Support with a tip if you can, or just stop by and say hi—no pressure at all, wishing you good health!"</em><br/>
  WeChat tips support <strong>anonymous sending</strong> and an optional <strong>note</strong> (say hi or suggest an extension idea!).
</p>

<p align="center">
  <img src="https://img.sqnori.com/2026/11/d2f19471e015c047bdeaf020ac6a3ea8.jpg" width="210" alt="WeChat Tip QR Code" />
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://img.sqnori.com/stickers/Nori_love.webp" width="196" alt="Nori Love Sticker (Artist: MihuaShi @十一飒)" />
</p>

<p align="center">
  <sub>
    Sticker artist: MihuaShi <a href="https://www.mihuashi.com/profiles/368212">@十一飒</a> | Commissioner: @云纪 (Nori)<br/>
    Free for personal chat stickers; <strong>no AI training/generation, no claiming as your own OC, and no commercial use</strong>. See <a href="https://img.sqnori.com/stickers/LICENSE">stickers/LICENSE</a> &amp; <a href="./ASSETS_LICENSE.md">ASSETS_LICENSE.md</a>.
  </sub>
</p>

</details>

<!-- 6. Thank-you line + English Studio Crest -->
<p align="center">
  <img src="https://img.sqnori.com/stickers/Nori_sparkle.webp" width="56" align="middle" alt="Nori Sparkle" />
  &nbsp;If this extension helped you out, a Star or a quick note makes all three of us super happy!
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/crest?mode=dark&amp;lang=en" />
    <img src="https://readme.sqnori.com/svg/crest?mode=light&amp;lang=en" alt="Made with love by Nori, Yunhui & Gemini" />
  </picture>
</p>

<p align="center">
  <sub>
    Commissioned Nori stickers (<code>Nori_*.webp</code>) by MihuaShi <a href="https://www.mihuashi.com/profiles/368212">@十一飒</a> (commissioned by @云纪, see <a href="https://img.sqnori.com/stickers/LICENSE">stickers/LICENSE</a>); bundled UI icons from Phosphor Icons (MIT); other decorative visuals are AI-generated (including fan-art adaptations)—see <a href="./ASSETS_LICENSE.md">ASSETS_LICENSE.md</a>.
  </sub>
</p>
