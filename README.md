<p align="center">
  <img src="https://readme.sqnori.com/hero/keepsake-journal.webp" width="176" alt="拾光手账 cortico-world-keepsake-journal" />
</p>

<h1 align="center">拾光手账 · cortico-world-keepsake-journal</h1>

<p align="center">
  Cortico / Coopanion 的<strong>陪伴向共享日历、大学课程表与待办手账 World 扩展</strong>：把纪念日、生日倒计时、离散周次课表、本地 <code>todo.md</code> 留痕与手机扫码手账收进同一本轻量纸页里，既给 Coo 极简客观的日程感知，也把可拖动封面、自适应字号与 34 枚本地矢量印记留给你的日常使用。
</p>

<p align="center">
  简体中文 ｜ <a href="./README_en.md">English</a>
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

> **Cortico 分层与标签**：`kind = "world"` · `api = 6` · Tags：`companion`、`sensitive-data`、`experimental`（公开扩展市场「陪伴」分类；系统提示词会注入手账摘要，因此如实标注 `sensitive-data`）
>
> **相关文件**：[更新日志](CHANGELOG.md) ｜ [素材与配图版权声明](ASSETS_LICENSE.md) ｜ [工具自描述清单](describe.json)

---

<!-- UNNORI-GALLERY:START -->
<p align="center">
  <img src="https://img.sqnori.com/readme/screenshots/keepsake-journal/01-cover.webp" width="840" alt="拾光手账 宣传首图" />
</p>
<!-- UNNORI-GALLERY:END -->

## ✨ 核心能力

- **共享日历 · 拾光与生日纪念**：离线内置公历、农历、二十四节气与传统/国际节日，按年自动缓存中国法定节假日与调休（「休 / 班」）；月历日格以 34 枚本地 Phosphor Icons Duotone 双色矢量印记按种类去重展示。支持 5 类记录（生日 / 纪念日 / 倒计时 / 周期日 / 日程）、10 款情景贴纸、自定义里程碑天数（留空默认不启用），以及带出生年份的生日自动算岁数与「已来这人间」精确到两位小数的日/周/月/年快速切换条。
- **去适配化大学课程表**：完整覆盖学期第 1 周周一校验、冬夏令时作息模板一键切换、离散周次数组（支持 `"1-16"` / `"1-16单"` / `"2-16双"` / `"1-3,5,8,11"` 不规则实验周）、单节自定义绝对时间，以及不破坏主课表的**单日调课覆盖层**（停课 / 全天停课 / 换教室改时 / 临时加课 / 调休按周几上课）。支持把课表截图、PDF 或表格发给 Coo，通过 `compact` 紧凑文本行一次性省流批量导入。
- **待办 · 心愿与本地 `todo.md` 留痕联动**：手账自建待办可独立记录，也可挂载到时光卡片或课程自动算完成进度；关联本地 `todo.md` 后自动解析日期分节、子项详情与到期日，**默认只读留痕**（勾选后记入留痕并通知 Coo，不改动原文件），亦可显式开启原地 `- [x]` 回写（不删行），原文件删行后自动归入「时光留痕」不产生冲突。
- **手账视觉与双语体验**：宿主页签无缝融合 Cortico 主题明暗与主强调色，原生提供完整简体中文与 English 双语界面（并支持外部 `locales/<lang>.json` 词条覆盖）；支持导入封面图后直接在顶部横幅**原地拖动、滚轮/滑块缩放（`100%–250%`）或一键清除封面**；支持受控全局字号缩放（`85%–130%`）、按内容实际高度自适应滚动的日程与时光卡片容器、可选课表表格线，以及默认关闭、按需缓存的 OFL-1.1 手写/文楷字库或本地 `assets/font.woff2` 槽位。
- **手机扫码与安全护栏 CalDAV 同步**：局域网手机页采用 32 字节随机令牌与 `HttpOnly; SameSite=Strict` Cookie；提供综合 `/calendar.ics` 与独立 `/timetable.ics` 只读订阅；CalDAV 同步默认关闭，开启后默认采用**「手账 → 手机」单向推送**与双侧防误删锁（`allowRemoteDelete` / `allowLocalDelete` 默认均关），双向模式并发修改自动暂停并弹出三选一冲突合并。

---

## 🚀 30 秒本地启用

1. **从扩展市场安装（推荐）**：在 Cortico / Coopanion WebUI 的「World 扩展 → 扩展市场」搜索并安装 **`cortico-world-keepsake-journal`**，重启宿主后启用「拾光手账」。
2. **本机目录开发安装**：克隆仓库并执行验证，随后在 WebUI 的「World 扩展 → 扩展市场」选择本机目录安装，重启宿主后启用：

```bash
pnpm install
pnpm run verify
```

启用后，在 Cortico WebUI 左侧进入「拾光手账」面板即可使用；如需手机扫码访问，可在配置中将 `bindAddress` 设为 `0.0.0.0` 并重启 World（如不需要独立 HTTP 服务，将 `port` 设为 `0` 即可关闭）。

---

## 📖 核心机制与使用体验

### 1. 共享日历、封面原地构图与可选手账字体

> <img src="https://img.sqnori.com/stickers/Nori_peek.webp" width="58" align="left" alt="Nori 扶墙探头暗中观察" />
> <strong>纯用户侧体验，零模型 Token 消耗</strong>：手账封面、34 枚本地矢量印记、火漆盖章邮戳、节气/无早八眉批与可选字体均只在 WebUI 侧渲染，绝不注入提示词或工具回执，不占用一丁点模型上下文。<br clear="left" />

- **封面原地拖动缩放与一键清除**：在顶部横幅点击「自定义封面 / 换封面」导入图片（或点击「调位置」）后，无需弹出额外裁剪窗口，直接在横幅内按 1:1 比例拖动构图并使用滚轮或滑块缩放，满意后点击「保存更改」即热保存并同步至手机端；随时可点「清除封面」一键还原默认纸纹。
- **受控字号、自适应滚动与可选字体**：在「同步与外观中心 → 字体、字号与课表视图」中提供 `85%–130%`（步进 `5%`）全局字号缩放与课表网格线开关；选中日日程与时光卡片均按实际内容高度自动启用内滚动，日常记录精炼平铺、内容较多时不把页面拉成无底洞。默认关闭自定义手写字体且零外网请求，开启后可按需从 `fontsforletters.sqnori.com` 缓存已审核 OFL-1.1 开源字体（带 SHA-256 校验），或直接读取本机 `<dataDir>/keepsake-journal/assets/font.woff2`。

<p align="center">
  <a href="https://img.sqnori.com/readme/screenshots/keepsake-journal/02-shot-2.webp">
    <img src="https://img.sqnori.com/readme/screenshots/keepsake-journal/02-shot-2.webp" width="740" alt="拾光手账 浅色主题中文日历与拾光卡片界面" />
  </a>
  <br />
  <sub>浅色主题 · 中文界面：顶部可调封面横幅、火漆盖章纪念日与倒计时双卡、农历/节气/法定调休月历印记，以及右侧自适应滚动的当日日程与时光卡片（点击查看大图）</sub>
</p>

### 2. 大学课表批量导入与单日调课护栏

- **缺关键信息先核对**：使用 `kj_timetable_write(action="upsert")` 批量写入前，若缺少第 1 周周一日期、课程周次或学校作息，会拒绝猜测写入并明确提示先向你确认；支持 `compact` 紧凑文本行格式（如 `高等数学|张教授|1/1-2/1-16/教A-201;4/1-2/1-16/教A-201|4`），整学期导入输出体积压缩约 80%。
- **12 色防撞与覆盖层**：自动配色结合黄金角跳色与同日相邻节次防撞算法，满课也能清晰区分；支持夏/冬令时与多校区作息一键切换、无早课眉批提示，临时停课、换教室、加课或法定调休换星期统一走 `overrides` 单日覆盖层，不破坏原始周课表。

<p align="center">
  <a href="https://img.sqnori.com/readme/screenshots/keepsake-journal/03-shot-3.webp">
    <img src="https://img.sqnori.com/readme/screenshots/keepsake-journal/03-shot-3.webp" width="740" alt="拾光手账 深色主题中文大学课程表与单日调课界面" />
  </a>
  <br />
  <sub>深色主题 · 中文界面：随宿主自动融合的暗色课表视图、周次与作息模板切换、今日无课/明日无早课提示、单日临时加课覆盖条与防撞配色网格（点击查看大图）</sub>
</p>

### 3. 本地 `todo.md` 留痕、完整双语界面与 CalDAV 保险同步

- **默认不碰原文件**：关联外部 `todo.md` 后默认处于只读留痕模式，自动归并缩进子项与 `HH:mm` 时刻详情；在手账勾选时记录留痕并向 Coo 推送客观变更事件。仅当你显式勾选开启「原地写回 `- [x]`」且人工点击时，才会原地标记 `- [x]`（绝不删行）。
- **三档同步方向 + 双删锁**：CalDAV 支持 `push_only`（默认，仅手账推送到手机，绝不改手机旧日程）、`pull_only`（对手机 100% 只读）与 `two_way`（带冲突检测与三选一合并）；防误删锁配合 `detached` 断联状态，防止双向同步下把单侧已删日程重新复活。
- **完整中英双语与外部词条扩展**：随 Cortico 宿主语言自动切换完整中文 / English 界面（含日历农历节气、课表作息、待办筛选项与 `.ics` 导出标题），并可在 `<dataDir>/keepsake-journal/locales/<lang>.json` 放入自定义语言包进行热覆盖。

<p align="center">
  <a href="https://img.sqnori.com/readme/screenshots/keepsake-journal/04-shot-4.webp">
    <img src="https://img.sqnori.com/readme/screenshots/keepsake-journal/04-shot-4.webp" width="760" alt="拾光手账 浅色主题英文待办与本地 todo.md 只读留痕界面" />
  </a>
  <br />
  <sub>浅色主题 · 英文界面：完整 English UI 本地化、快捷录入与多维状态筛选，以及带只读留痕徽标的 <code>todo.md</code> 外部任务联动（点击查看大图）</sub>
</p>

---

## 🛡️ 隐私边界与网络透明说明

> <img src="https://img.sqnori.com/stickers/Nori_plead.webp" width="58" align="left" alt="Nori 流汗双手合十提醒" />
> <strong>联网与数据去向如实告知</strong>：所有手账记录、课表与留痕仅存于你本机部署目录 `<dataDir>/keepsake-journal/`；CalDAV 密码单独保存在部署 `.env` 的 `CORTICO_KEEPSAKE_JOURNAL_CALDAV_PASSWORD`，明文局域网端永不暴露宿主机文件路径或密码。<br clear="left" />

| 数据 / 网络通道 | 默认状态 | 说明与隐私边界 |
| :--- | :---: | :--- |
| 本机手账与课表存储 | 开启（纯本地） | 存于 `<dataDir>/keepsake-journal/store.json`，可通过 Cortico 存储管理一键清理（绝不误删用户 `locales/`） |
| 系统提示词摘要（`ENV_PROMPT`） | 开启 | 每轮对话仅向你配置的模型服务端注入今日日历、近期倒计时/纪念日、高优待办与今日课表摘要（约 205 Token 骨架）；若填有真实姓名或具体教室会随模型调用发送 |
| 中国法定节假日缓存 | **默认开启** | World 启动后按年从 `fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/{year}.json`（GitHub 兜底）拉取公开节假日 JSON 缓存到本地，**不上传任何用户数据**；离线自动降级，可在配置中关闭 `holidays.enabled` |
| 云端 OFL-1.1 手账字库 | **默认关闭** | 未开启时零外网请求；手动开启并拉取清单时仅访问 `fontsforletters.sqnori.com/catalog.json`（可自定义源或改用离线本地字体），下载经 SHA-256 校验并本地缓存 |
| 局域网手机手账与 `.ics` | 仅监听 `127.0.0.1` | 需主动将 `bindAddress` 设为 `0.0.0.0` 才对局域网开放；强校验 32 字节随机令牌与 `HttpOnly; SameSite=Strict` Cookie，可随时轮换令牌或设 `port = 0` 关闭 |
| CalDAV 日历同步 | **默认关闭** | 仅连接你填写的 CalDAV 服务器，默认单向推送（`push_only`）且双侧防误删锁关闭 |

---

## 🧩 Cortico 契约、Tags 与 Philosophy 对齐

> <img src="https://img.sqnori.com/stickers/Nori_idea.webp" width="58" align="left" alt="Nori 亮起小灯泡" />
> <strong>四层边界与极简回执</strong>：本扩展严格定位在 World 层，不读写 Bot Memory、不绑定任何 Persona、不注入任何角色名或语气指令；工具出口经 <code>src/receipt.ts</code> 裁剪 UI 装饰与内部字段，把省下来的上下文全留给真正的对话。<br clear="left" />

- **契约与自描述**：`cortico.kind = "world"`、`cortico.api = 6`，完整提供 [describe.json](describe.json) 声明 8 个读写分离工具（全工具声明仅 1,995 est. tokens）、3 类事件与 1 份环境提示词，全部通过 `pnpm check:extension` 构造与自描述校验。
- **标签说明**：
  - `companion`：面向日常陪伴的共享日历、课表与手账。
  - `sensitive-data`：随模型调用向模型端点注入用户主动记录的课表、待办与日程摘要，如实声明。
  - `experimental`：当前处于 `0.3.x` 演进阶段，持续收集真实场景反馈。
  - 全部 3 类事件（`keepsake_journal.reminder`、`keepsake_journal.panel_change`、`keepsake_journal.caldav_synced`）均统一采用 `origin: "external"` 外部事件隔离框架。
- **Philosophy 三原则真实落点**：
  - **面向未来设计**：8 个高内聚、严格读写分离的 `kj_*` 工具围绕客观数据对象建模，不写死交互脚本；`ENV_PROMPT.md` 仅约 205 Token，不替模型限定表达方式。
  - **最小先验干预**：仅对会导致数据失真的机械前提（如 `kj_timetable_write(action="upsert")` 缺失第 1 周周一日期）做前置校验并提前声明，其余自由组合由 Coo 自主决策。
  - **诚实的认知论**：空列表与无课日诚实返回 `{ status: "empty" }`，工具失败统一返回 `{ text, failed: true }`，外部 `todo.md` 删行后保留客观留痕状态，绝不伪造记录或情绪。

---

## ⚙️ 常用配置项

以下配置均位于 `worlds.keepsake-journal.*`，标注「热生效」的项目修改后无需重启 World：

| 配置项 | 默认值 | 热生效 | 说明 |
| :--- | :--- | :---: | :--- |
| `port` | `17820` | 否 | 独立 HTTP 与手机扫码服务端口；设为 `0` 关闭 |
| `bindAddress` | `"127.0.0.1"` | 否 | 设为 `"0.0.0.0"` 向局域网开放手机扫码与 `.ics` 订阅 |
| `reminderTime` | `"08:30"` | ✅ | 每日提醒触发时刻（当地时区 24 小时制 `HH:mm`） |
| `notifyOnPanelChange` | `true` | ✅ | 在手账面板操作后合并推送客观变更事件 |
| `panelChangePolicy` | `"high"` | ✅ | `"high"` 仅通知新增卡片与高优待办；`"all"` 通知全部变更 |
| `todoFilePath` / `todoFileWriteBack` | `""` / `false` | ✅ | 关联外部 `todo.md` 路径与是否开启人工勾选原地回写 `- [x]` |
| `coverImagePath` / `coverPosition.*` | `""` / `50, 50, 1` | ✅ | 自定义封面图路径与横幅构图坐标（`x/y: 0–100`，`zoom: 1–2.5`） |
| `font.enabled` / `font.scale` | `false` / `1` | ✅ | 可选手账字体开关与全局受控字号缩放（`0.85–1.30`） |
| `timetableGridLines` | `true` | ✅ | 显示课程表表格线（关闭后切换为轻盈无框卡片） |
| `holidays.enabled` | `true` | ✅ | 按年联网缓存公开法定节假日与调休（关闭后离线农历节气仍可用） |
| `caldav.enabled` / `caldav.direction` | `false` / `"push_only"` | 开关需重启 / 策略✅ | CalDAV 同步开关、方向（`push_only` / `pull_only` / `two_way`）与双删锁 |

---

## 🧰 全部暴露工具、推送事件与本地验证

<details>
<summary>📋 查看全部 8 个工具、3 类推送事件与本地验证命令</summary>

### 暴露工具（8 个 · 严格读写分离）

| 工具名 | 权限 | 用途 |
| :--- | :---: | :--- |
| `kj_moment_list` | 读 | 按类型、日期范围、关键词分页查询时光卡片及挂载待办进度 |
| `kj_moment_write` | 写 | 新增（`add`）、更新（`update`）或删除（`delete`）倒计时、纪念日、生日、周期与日程卡片 |
| `kj_todo_list` | 读 | 分页筛选手账待办、`todo.md` 条目或时光留痕（可按卡片/课程筛选） |
| `kj_todo_write` | 写 | 新增（`add`）、更新（`update`）、勾选（`toggle`，含 `md-*`）或删除（`delete`）待办 |
| `kj_timetable_get` | 读 | 查询今日/指定日/整周展开课表（含调课）、课程列表或单门课详情 |
| `kj_timetable_write` | 写 | 配置学期作息（`term`）、批量录入整学期课表（`upsert`，优先 `compact`）或删除课程（`delete`） |
| `kj_timetable_override` | 写 | 管理单日调课覆盖（`upsert` / `delete`：停课、换教室改时、加课或调休换星期） |
| `kj_sync_now` | 读/执行 | 按当前方向策略立即执行一次 CalDAV 同步并返回冲突摘要 |

### 推送事件（3 类，均采用 `origin: "external"`）

| 事件类型 | 触发模式 | 触发时机 |
| :--- | :---: | :--- |
| `keepsake_journal.reminder` | `flush` | 卡片进入提前提醒日、自定义里程碑或当日日程提醒 |
| `keepsake_journal.panel_change` | `debounce` | 手账界面新增卡片、勾选待办、标记外部 `todo.md` 或变更单日调课 |
| `keepsake_journal.caldav_synced` | `debounce` | CalDAV 同步拉取到远端日历日程新增、修改或删除 |

### 本地验证与打包核验命令

```bash
pnpm run verify
pnpm describe:extension <本目录绝对路径>
pnpm check:extension <本目录绝对路径>
```

</details>

<!-- 1. 明暗自适应四角星渐隐分割线 -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/divider?mode=dark" />
    <img src="https://readme.sqnori.com/svg/divider?mode=light" alt="divider" width="100%" />
  </picture>
</p>

<!-- 2. 云纪的 Cortico 扩展家族（Unnori Suite — 由 templates/unnori-suite.json 一键同步） -->
<details>
<summary>✨ 云纪的 Cortico 扩展家族（Unnori Suite）</summary>

<!-- UNNORI-SUITE:START -->
| 分类 | 扩展 | 扩展市场包名 | 简介 | 链接 |
| :--- | :--- | :--- | :--- | :---: |
| 陪伴 | 漂流瓶 (Bottle) | `cortico-world-bottle` | 和桌宠一起写信、捞信、回信与留小纸条的海边信箱 | [GitHub](https://github.com/Unnori/cortico-world-bottle-client) / [npm](https://www.npmjs.com/package/cortico-world-bottle) |
| 陪伴 | **拾光手账 (Keepsake Journal)** | `cortico-world-keepsake-journal` | 共享日历、大学课程表、纪念日倒计时、todo.md 留痕与 CalDAV 同步手账 | **[已在此处]** |
| 游戏 | 跳舞的线 (Dancing Line) | `cortico-world-dancingline` | 可逆 Steam 注入与双语立绘气泡陪玩伴侣 | [GitHub](https://github.com/Unnori/cortico-world-dancingline) / [npm](https://www.npmjs.com/package/cortico-world-dancingline) |
| 游戏 | Steam 伴侣 | `cortico-world-steam` | Steam 状态感知、战绩汇报与游戏陪伴工具集 | [GitHub](https://github.com/Unnori/cortico-world-steam) / [npm](https://www.npmjs.com/package/cortico-world-steam) |
| 游戏 | PEAK 爬山伴侣 | `cortico-world-peak` | 深入 PEAK 游戏内协助攀爬与救援的桌宠 Mod（开发中） | 开发中 |
| 通讯 | 微信 ClawBot | `cortico-world-wechat-claw` | 微信桌面端消息观察与对话桥接 | [GitHub](https://github.com/Unnori/cortico-world-wechat-claw) / [npm](https://www.npmjs.com/package/cortico-world-wechat-claw) |
| 通讯 | 企业微信 WeCom | `cortico-world-wecom` | 企业微信应用双向消息与客服通道 | [GitHub](https://github.com/Unnori/cortico-world-wecom) / [npm](https://www.npmjs.com/package/cortico-world-wecom) |
| 工具 | Office 办公 | `cortico-world-office` | 文档与应用协作陪伴边界扩展 | [GitHub](https://github.com/Unnori/cortico-world-office) / [npm](https://www.npmjs.com/package/cortico-world-office) |
| 工具 | OpenCode Quota | `cortico-world-opencode-quota` | 用量与配额状态诊断面板 | [GitHub](https://github.com/Unnori/cortico-world-opencode-quota) / [npm](https://www.npmjs.com/package/cortico-world-opencode-quota) |
| 模型 | Gemini Gateway | `cortico-provider-gemini-gateway` | 多姿势接入 Gemini 能力的轻量网关端点 | [GitHub](https://github.com/Unnori/cortico-provider-gemini-gateway) / [npm](https://www.npmjs.com/package/cortico-provider-gemini-gateway) |
| 模型 | OpenCode Provider | `cortico-provider-opencode` | 面向 OpenCode 协议兼容的模型接入端 | [GitHub](https://github.com/Unnori/cortico-provider-opencode) / [npm](https://www.npmjs.com/package/cortico-provider-opencode) |
<!-- UNNORI-SUITE:END -->

</details>

<!-- 3. 专属动态小纸条卡片（按扩展定制 readme/notes/keepsake-journal.json） -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/note/@keepsake-journal?mode=dark" />
    <img src="https://readme.sqnori.com/note/@keepsake-journal?mode=light" alt="Cat Note" />
  </picture>
</p>

<!-- 4. 自制 OC 举牌计数器 -->
<p align="center">
  <img src="https://counter.sqnori.com/@Unnori.cortico-world-keepsake-journal?length=5&amp;height=112&amp;gap=2&amp;hd=1" alt="Visits" />
</p>

<!-- 5. 折叠微信赞赏区（210px 赞赏码 + 196px Nori_love.webp 视觉等高配对） -->
<details>
<summary>☕ 请猫猫喝杯奶茶（微信赞赏与留言）</summary>

<p align="center">
  <em>“有钱的捧个钱场，没钱的捧个人场～啥都不捧也可以～祝身体倍儿棒！”</em><br/>
  微信扫码赞赏时<strong>可以选择匿名</strong>，也欢迎顺手<strong>留下一句话</strong>（打个招呼或点播想看的扩展都行～）
</p>

<p align="center">
  <img src="https://img.sqnori.com/2026/11/d2f19471e015c047bdeaf020ac6a3ea8.jpg" width="210" alt="米诺Minus 的微信赞赏码" />
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://img.sqnori.com/stickers/Nori_love.webp" width="196" alt="云纪递爱心表情包（画师：米画师 @十一飒）" />
</p>

<p align="center">
  <sub>
    右侧表情包画师：米画师 <a href="https://www.mihuashi.com/profiles/368212">@十一飒</a> ｜ 约稿人：@云纪<br/>
    允许日常聊天用作表情包，<strong>严禁 AI 生图/训练投喂、冒作个人 OC 或任何商业用途</strong>，完整条款见 <a href="https://img.sqnori.com/stickers/LICENSE">stickers/LICENSE</a> 与 <a href="./ASSETS_LICENSE.md">ASSETS_LICENSE.md</a>。
  </sub>
</p>

</details>

<!-- 6. 轻量撒花感谢语 + 三 OC 联名署名章 + 分层版权一行说明 -->
<p align="center">
  <img src="https://img.sqnori.com/stickers/Nori_sparkle.webp" width="56" align="middle" alt="Nori 抱爱心撒花" />
  &nbsp;如果这个小扩展正好帮到你，欢迎点颗 Star 或在赞赏栏留句话，三只小家伙都会超开心～
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/crest?mode=dark" />
    <img src="https://readme.sqnori.com/svg/crest?mode=light" alt="Made with love by 云纪 & 云洄 & Gemini" />
  </picture>
</p>

<p align="center">
  <sub>
    云纪表情包（<code>Nori_*.webp</code>）画师：米画师 <a href="https://www.mihuashi.com/profiles/368212">@十一飒</a>（约稿人 @云纪，见 <a href="https://img.sqnori.com/stickers/LICENSE">stickers/LICENSE</a>）；内置矢量图标源自 Phosphor Icons（MIT）；其余装饰配图均为 AI 辅助生成（含二创改造形象），详见 <a href="./ASSETS_LICENSE.md">ASSETS_LICENSE.md</a>。
  </sub>
</p>
