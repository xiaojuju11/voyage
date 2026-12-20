# Phase 2 UI 令牌与组件契约（Editorial Field Guide）

> **适用对象**：Phase 2 并行改造的 3 个 Helium 子 Agent（`Helium-A / Helium-B / Helium-C`）与 Phase 3 集成验收。  
> **单一事实来源**：CSS 变量见 `app.wxss`，JS 侧色值（Modal / `<map>` / Canvas 海报）见 `utils/theme.js`，图标见 `styles/icons.wxss`。  
> **修改禁区**：Phase 2 严禁修改 `app.json`、`app.wxss`、`utils/theme.js`、`styles/*`、`components/*`、`custom-tab-bar/*`、`server/*`（除非协调器额外授权）。

---

## 一、全局 CSS 变量（`app.wxss`）与 JS 常量（`utils/theme.js`）

### 1.1 Color Tokens（全站禁止写死任何其他 Hex）

| CSS 变量 | Hex / 值 | `utils/theme.js` 键 | 用途 |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#FAFAF8` | `BG_CANVAS` | 全局页面画布底 |
| `--bg-surface` | `#FFFFFF` | `BG_SURFACE` | 卡片 / 弹层 / 输入栏 / TabBar 底 |
| `--bg-subtle` | `#F2F1EC` | `BG_SUBTLE` | 弱底块 / 骨架条 / 未选中分段底 / 禁用态 |
| `--bg-accent-soft` | `#EDF2EF` | `BG_ACCENT_SOFT` | 极低饱和雾松绿轻强调 |
| `--brand` | `#1C3D33` | `BRAND` | 品牌松墨深绿（主 CTA / 选中指示 / 关键强调） |
| `--brand-pressed` | `#142D25` | `BRAND_PRESSED` | 主按钮按下态（纯色压暗） |
| `--brand-muted` | `#4E6B60` | `BRAND_MUTED` | 次级品牌字 / 链接 / 活跃节点 |
| `--ink-primary` | `#1B1E1C` | `INK_PRIMARY` | 一级标题 / 正文 / 金额数字 |
| `--ink-secondary` | `#555956` | `INK_SECONDARY` | 次级说明 / 日期元信息 / 表单标签 |
| `--ink-tertiary` | `#747873` | `INK_TERTIARY` | 占位符 / 辅助注释 / 未选中图标 |
| `--border-hairline` | `#E6E5E0` | `BORDER_HAIRLINE` | 全站默认 `1rpx solid` 分割与描边 |
| `--border-strong` | `#CFCDC6` | `BORDER_STRONG` | 聚焦框 / 次级按钮描边 / 选中外框 |
| `--border-brand` | `#B8C9C0` | `BORDER_BRAND` | `--bg-accent-soft` 配套轻边线 |
| `--success` / `--success-bg` | `#2B6240` / `#ECF3EE` | `SUCCESS` / `SUCCESS_BG` | 完成 / 账平 / 同步成功 |
| `--warning` / `--warning-bg` / `--warning-line` | `#8C5A1E` / `#F7F1E7` / `#E4D4BA` | `WARNING` / `WARNING_BG` | 离线提示 / 提醒 |
| `--accent-warm` | `#C47A34` | `ACCENT_WARM` | 评分星标 / 克制暖点缀 |
| `--danger` / `--danger-bg` / `--danger-line` | `#A63A2E` / `#F9EEEB` / `#E6C4BE` | `DANGER` / `DANGER_BG` | 删除 / 超支 / 校验错误 |
| `--scrim-photo` | `linear-gradient(180deg, rgba(16,24,20,0) 40%, rgba(16,24,20,0.68) 100%)` | — | 摄影图底部唯一合法柔和暗角 |
| `--mask` | `rgba(20, 24, 21, 0.42)` | `MASK` | 弹层与弹窗遮罩 |

> ✅ **历史别名已清零（Phase 3 收口）**：所有旧 CSS 变量（`--paper` / `--ink-green` / `--font-hand` / `--tape` 等）与旧 `THEME.*` 别名已从 `app.wxss` 与 `utils/theme.js` 彻底移除，全站 100% 运行在新版 Editorial Field Guide 令牌体系上。

### 1.2 字体、字号、间距、圆角与阴影

- **字体族**：`--font-sans`（全站正文/按钮/表单/列表/金额/标签），`--font-display`（**仅限**品牌英文 `Voyage`、大封面主标题、分享海报主标题）。
- **数字等宽**：所有日期、时间、金额、天数、评分、里程必须加 `.tnum` 或 `font-variant-numeric: tabular-nums;`。
- **字号下限**：硬性下限 **`24rpx`（12px）**（仅 `custom-tab-bar` 文案豁免 `22rpx`）。推荐阶梯：`48rpx` Display / `40rpx` Page / `32rpx` Section / `30rpx` Card / `28rpx` Body / `24rpx` Meta。
- **间距**：`--space-page: 32rpx`（全站统一左右安全边距）、`--space-section: 48rpx`（区块间距）、`--space-card-gap: 20rpx`（卡片间距）。
- **圆角（严格 4 档 + 弹层顶角）**：`--r-sm: 8rpx`、`--r-md: 12rpx`、`--r-lg: 20rpx`、`--r-sheet: 24rpx`、`--r-pill: 999rpx`（仅限极少筛选 Chip / 圆点 / 圆形图标钮）。
- **阴影（严格 2 档）**：默认卡片**无阴影**（靠色差 + `1rpx solid var(--border-hairline)` 分层）；`--elev-1` 仅用于浮动搜索框/海报预览；`--elev-2` 仅用于底部固定栏与 Bottom Sheet。

---

## 二、全局共享样式类名

- **`app.wxss`（全局自动可用）**：
  - `.page`：页面容器（自带 `--bg-canvas` 与自定义 TabBar 底部安全区）
  - `.tnum`：`font-variant-numeric: tabular-nums`
  - `.v-btn` + 变体 `.v-btn--primary` / `.v-btn--secondary` / `.v-btn--ghost` / `.v-btn--danger` + 尺寸 `.v-btn--sm` / `.v-btn--md` / `.v-btn--block` + `hover-class="v-btn--hover"`
  - `.v-card`：白底 + `1rpx solid var(--border-hairline)` + `20rpx` 圆角 + `28rpx 32rpx` 内边距（无阴影）
  - `.v-divider`：`1rpx solid var(--border-hairline)` 实线分割
  - `.offline-bar` / `.offline-bar__text` / `.offline-bar__btn`：统一离线重试条
  - **按钮宽度已从根源修复**：`app.wxss` 已覆盖 `button:not([size='mini'])`，Phase 2 页面**严禁再写 `width: auto !important`**。
- **`styles/shared.wxss`（按需 `@import`）**：
  - `.csh-page` / `.csh-tab-page` / `.card` / `.info-row` / `.info-label` / `.info-value` / `.overlay` / `.sheet` / `.grabber` / `.sheet-title` / `.sheet-subtitle` / `button.close-button` / `button.primary-button` / `.pill` / `.data-note`（全部已升级为无虚线、无彩条顶边、无厚底阴影的新基线）。

---

## 三、`app-icon` 单色线性图标清单（1.65px Lucide 风格）

统一使用 `<app-icon name="<图标名>" size="36" />`（需在页面 `.json` 的 `usingComponents` 注册 `"app-icon": "/components/app-icon/app-icon"`）。**禁止在业务代码中使用任何 Emoji 或 Unicode 符号代替图标**。

| 分组 | 可用 `name` 值 | 说明 / 替换对应 |
| :--- | :--- | :--- |
| **账本分类** | `dining`, `transport` (`train`), `stay` (`bed`), `ticket`, `receipt`, `wallet`, `money` | 替换 `🍜 🚗 🏨 🎫 🧾` |
| **天气与时间** | `weather`, `umbrella`, `clock`, `calendar` (`cal`), `bell` | 替换 `🌦️ ⏱️` |
| **路线与地点** | `map-pin` (`pin`), `route`, `route-w`, `compass`, `car`, `walk`, `flag`, `camera` | 替换 `📍` 与 `index.wxss` 内联 SVG |
| **内容与工具** | `bag`, `backpack`, `list`, `note`, `book`, `sparkle` (`spark`/`ai`), `sparkle-w`, `filter`, `sort`, `phone`, `info`, `settings`, `copy`, `refresh` | 替换 `✦ 💡` 与分散 SVG |
| **交互与操作** | `search`, `plus`, `plus-w`, `minus`, `close`, `edit`, `trash`, `trash-danger`, `share`, `share-w`, `send`, `send-w`, `check`, `check-w`, `more` | 替换 `✎ ✂ × ＋ ✓ •••` |
| **导航与排序** | `chevron-right` (`chevron`), `chevron-left`, `arrow-up`, `arrow-down` | 替换 `› ‹ ↑ ↓` |
| **收藏与成员** | `star`, `star-w`, `star-filled`, `user`, `users` | 替换 `★ ☺`（`star-filled` 为暖琥珀 `#C47A34`） |

> 后缀 `-w` 表示纯白图标（用于 `--brand` 深绿底按钮或深色照片角标上）；`trash-danger` 为警示红 `#A63A2E`。

---

## 四、公共组件标准用法

### 4.1 `<app-button>`（`components/app-button`）
```xml
<app-button type="primary" size="lg" block icon="plus-w" bind:tap="goCreate">新建行程</app-button>
<app-button type="secondary" size="md" bind:tap="onCancel">取消</app-button>
<app-button type="danger" size="md" block bind:tap="onDelete">删除行程</app-button>
<app-button type="ghost" size="sm" bind:tap="onMore">查看全部</app-button>
```
- `type`：`primary` | `secondary`（兼容 `outline`） | `soft` | `ghost` | `danger`
- `size`：`sm`（`64rpx`） | `md`（`76rpx`） | `lg`（`88rpx`，默认）
- `block` / `disabled` / `loading` / `icon` / `iconSize`（默认 `32`），圆角统一 `--r-md`（`12rpx`）。

### 4.2 `<page-head>`（`components/page-head`）
用于展示**上下文元信息 + 右侧操作槽**，避免与微信原生导航栏形成重复大标题：
```xml
<!-- 推荐：紧凑上下文条模式（原生导航栏已有页面标题时） -->
<page-head compact eyebrow="当前行程" title="{{tripTitle}}" sub="共 4 天 · 12 个安排">
  <view slot="action"><app-button type="ghost" size="sm" bind:tap="onSwitch">切换</app-button></view>
</page-head>
```
- **不要再传已废弃的 `left` / `right` / `right-width` / `right-height` 图片属性**（Phase 2 改造各页时一并删净）。

### 4.3 `<empty>`（`components/empty`）
透明无框通透空态，优先使用单色 `icon`（直连 `<app-icon>`，不再传无关联插画）：
```xml
<empty icon="star" title="还没有收藏的地点" desc="在地点详情点亮星标即可收藏" action-text="去找景点" action-primary bind:action="browseSpots" />
<empty compact icon="receipt" title="暂无记账记录，点击下方记一笔" />
```

### 4.4 `<loading>`（`components/loading`）
透明无框 `--bg-subtle` `8rpx` 矩形骨架：
```xml
<loading rows="{{3}}" text="正在读取行程…" />
<loading skeleton="{{false}}" inline text="正在生成路线…" />
```

---

## 五、自定义 TabBar 统一隐藏协议（`custom-tab-bar` + `utils/tabbar.js`）

所有 4 个 Tab 主页（`index` / `trips` / `favorites` / `profile`）**严禁**再使用 `tabBar.animate` hack 或漏掉隐藏逻辑，统一使用 `utils/tabbar.js`：

```js
const { syncTabBar, setTabBarHidden } = require('../../utils/tabbar');

// 1. Tab 页 onShow 同步选中态与可见性：
onShow() {
  syncTabBar(this, 1, this.data.sharePrompt); // index=0, trips=1, favorites=2, profile=3
}

// 2. 打开/关闭任何覆盖底部的 Modal / Bottom Sheet 时：
openModal() {
  setTabBarHidden(this, true);
  this.setData({ modalOpen: true });
}
closeModal() {
  this.setData({ modalOpen: false });
  setTabBarHidden(this, false);
}
```
> 底层 `custom-tab-bar/index.js` 同时兼容 `hidden` 与历史 `joinOpen` 状态，并提供 `bar.setHidden(boolean)` 方法。

---

## 六、10 条反 AI 味红线（Phase 2 验收一票否决项）

1. **禁止 `dashed` / `dotted` 边框**：全站所有分割线与卡片描边 100% 使用 `1rpx solid var(--border-hairline)`（或 `--border-strong`）。
2. **禁止彩色背景/卡片/进度条/按钮渐变**：严禁 `#163d32 -> #315a46`、`#e3f0e5 -> #f5f9f6`、酸橙绿进度条及 CSS 手绘太阳山峦；仅摄影图底部允许 `--scrim-photo`（透明度 `≤ 0.68`）。
3. **禁止假胶带与厚底 3D 阴影**：彻底删除所有 `::before` 胶带贴纸、`--tape`、`border-top: 4rpx` 彩条顶边、以及 `box-shadow: 0 4rpx 0` / `0 5rpx 0`。
4. **禁止任何 Emoji 与装饰 Unicode 符号**：主文案、分类图标、建议列表、操作按钮严禁出现 `📍 🍜 🚗 🏨 🎫 🧾 🌦️ ⏱️ 💡 ✦ ✎ ✂ ☺ ▤ ▣ ☰ ★`，必须全部替换为 `<app-icon>`。
5. **禁止全站大药丸按钮**：主提交按钮、输入框、大卡片、离线条统一 `12rpx` / `20rpx` 圆角，严禁滥用 `999rpx`。
6. **禁止双标题叠头与无关配图 Hero**：移除 `<page-head>` 底下再套欢迎大卡的冗余结构；记账/结算页彻底移除无关野餐图 `/images/story/picnic.jpg`。
7. **禁止硬编码 Hex、`!important` 宽度补丁与 `<24rpx` 蚂蚁字**：颜色一律走 CSS 变量或 `utils/theme.js`；正文与元信息字号一律 `>= 24rpx`（仅 TabBar 文案豁免 `22rpx`）。
8. **禁止黑死遮罩压字**：发现/灵感卡片优先“图上零文字 + 图下纯净排版”，封面图遮罩最高 `0.68`。
9. **禁止使用 `--font-hand` 与滥用衬线体**：全站正文/表单/标签/按钮/金额用 `--font-sans` + `.tnum`，`--font-display` 仅限品牌英文、大封面主标题与海报主标题。
10. **禁止 AI 腔文案与全角空格排版**：删除 `✦` 前缀、全角空格凑按钮排版（如 `生成路线预览　→`）与空洞宣传语，保持平实准确的工具语境。
