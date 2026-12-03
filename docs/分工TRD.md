# Voyage 旅行规划小程序 · 5 人分工 TRD（已归档）

> **⚠️ 本文档已于 2026-12-02 归档**：团队缩编为 csh + zxj 两人，当前唯一权威分工文档见 [`两人分工TRD.md`](./两人分工TRD.md)。本文仅作历史参考，所有权与任务以新文档为准。

> TRD = Team & Technical Requirement Document（分工与技术协作约定）
> 适用阶段：底部导航栏基建完成、四个 Tab 页为空白、二级页面待开发。
> 目标：**任何文件同一时间只有一个人拥有修改权**，从根本上避免两人同改产生冲突。

## 代号对照表

| 代号 | 角色 | 职责概览 |
|---|---|---|
| **yzh** | 首页模块负责人 | 首页 Tab + 新建行程 / 旅行日历 / 出行清单 / 备忘录 |
| **ljy** | 行程主线负责人 | 行程 Tab + 当日计划 / 天气弹层 / 路线地图 / 住宿弹层 |
| **py** | 行程财务与助手负责人 | 预算 / 记一笔 / 费用分摊 / 旅行助手 |
| **csh** | 收藏与我的负责人 | 收藏 Tab + 我的 Tab + 地点详情 / 加入行程弹层 / 清缓存弹层 / 关于 |
| **zxj** | 技术负责人（管理员，郑小君） | 全局基建、后端、路由预注册、合并发布 |

> 文档中所有 Owner、分支名、页面注释统一使用上述代号。

---

## 0. 现状与设计基准（自包含）

- 当前仓库只有 4 个空白 Tab 页（首页 / 行程 / 收藏 / 我的）+ 一套品牌蓝底部导航栏。
- 视觉基准：`D:/xwechat_files/wxid_ktr3sex71ozw22_cccc/msg/file/2026-11/Voyagr二级页面与弹层17张高清UI图/Voyagr优化原型/index.html`（优化原型 v2）及同目录 17 张高清 UI 图。
- 配色 token（已写在 `app.wxss`）：背景 `#EAF3FB`、卡片 `#FFFFFF`、主色 `#2E5FA3`、主色深 `#254D86`、浅蓝 `#D9E8F8`、极浅蓝 `#F0F6FD`、正文 `#1B2735`、次级 `#5C6B7A`、分割线 `#E4ECF4`、灰色 `#8A9AAA`。
- 旧的手账风说明书、`docs/design/voyage-optimized.html`、旧的 guide/plan 页面**已废弃**，不要参考、不要恢复。

---

## 1. 防冲突总原则（先读这一节）

1. **文件级独占**：一个文件只有一个 owner，其他人只读不改。跨 owner 的修改一律走「申请 → owner 改」流程。
2. **路由预注册**：所有二级页面路由由 zxj **开工前一次性**写进 `app.json` 并建好空白四件套（js/json/wxml/wxss）。各成员只往自己的页面目录里填内容，**全程不碰 `app.json`**。这是消除路由冲突的核心机制。
3. **公共文件只读**：`app.js`、`app.wxss`、`custom-tab-bar/`、`utils/api.js`、`project.config.json`、`sitemap.json` 只有zxj能改。需要全局样式/接口/组件时，报给 zxj统一加。
4. **样式各写各的**：页面样式写在自己目录的 `wxss` 里，**不往 `app.wxss` 加全局类**。确有跨页复用需求，报zxj提取为公共组件或全局类。
5. **提交只加自己的路径**：`git add` 必须明确到自己的目录，禁止 `git add .` / `git add -A`。
6. **不碰 main 分支**：每人只在自己的代号分支（`dev-yzh` 等）提交，合并由 zxj 统一做。

---

## 2. 文件所有权矩阵（唯一权威表）

| 文件 / 目录 | 唯一 Owner | 其他成员 | 改动申请方式 |
|---|---|---|---|
| `app.json` | zxj | 只读 | 新页面路径报zxj，由 zxj登记 |
| `app.js` | zxj | 只读 | 全局逻辑需求报zxj |
| `app.wxss` | zxj | 只读 | 全局样式/公共类需求报zxj |
| `custom-tab-bar/**` | zxj | 只读 | 导航栏问题报zxj |
| `utils/api.js` | zxj | 只读 | 新接口报zxj登记 |
| `project.config.json`、`sitemap.json` | zxj | 只读 | — |
| `README.md`、`docs/**` | zxj | 只读 | 文档修订报zxj |
| `components/**`（公共组件） | zxj | 只读 | 复用组件需求报zxj |
| `pages/index/**` | yzh | 只读 | yzh 独占 |
| `pages/trip-edit/**`、`pages/calendar/**`、`pages/checklist/**`、`pages/notes/**` | yzh | 只读 | yzh 独占 |
| `pages/trips/**`、`pages/trip-detail/**`、`pages/route/**` | ljy | 只读 | ljy 独占 |
| `pages/budget/**`、`pages/expense-edit/**`、`pages/settlement/**`、`pages/assistant/**` | py | 只读 | py 独占 |
| `pages/favorites/**`、`pages/spot-detail/**` | csh | 只读 | csh 独占 |
| `pages/profile/**`、`pages/about/**` | **zxj**（2026-12-01 从 csh 接手） | csh 只读 | 见第 3 节预案交接 |
| `server/`（仓库内后端） | zxj | 不参与 | — |

> profile/about 交接说明（2026-12-01）：按第 3 节 csh 模块预案，zxj 接手这两个目录。因 `profile.wxss` 原 `@import "../favorites/shared.wxss"` 和 `icons.wxss` 跨到 csh 目录，zxj 已将所需类直接内联到 `profile.wxss` 并移除 import，不再跨 owner 依赖；csh 的 `favorites/**` 保持不变。`profile.js` 也去掉了对 `favorites/model.js` 的 require，用户态改走 `api.auth.profile()` + `utils/auth.js`。

> 如某成员要把自己名下的某个模块转交他人，**必须先在群里说明并由 zxj更新本表**，交接完成前原 owner 仍负责。

---

## 3. 五人分工与页面清单

### yzh — 首页模块（对应设计稿 01 首页入口组）

| 类型 | 页面 | 工作目录 | 设计稿屏号 |
|---|---|---|---|
| Tab 主页面 | 首页 | `pages/index/` | —（已有空白页） |
| 二级页 | 新建行程 | `pages/trip-edit/` | s01 |
| 二级页 | 旅行日历 | `pages/calendar/` | s02 |
| 二级页 | 出行清单 | `pages/checklist/` | s03 |
| 二级页 | 备忘录 | `pages/notes/` | s04 |

**交付要点**：首页提供进入 4 个二级页的入口；新建行程用浅蓝底表单卡 + 54px 胶囊主按钮；日历选中日为浅蓝底蓝字；清单勾选框 22px、选中蓝底白勾；列表项图标容器统一 38×38 浅蓝圆角块。

### ljy — 行程主线模块（对应设计稿 02 行程入口组前半）

| 类型 | 页面 | 工作目录 | 设计稿屏号 |
|---|---|---|---|
| Tab 主页面 | 行程 | `pages/trips/` | —（已有空白页） |
| 二级页 | 当日计划 | `pages/trip-detail/` | s05 |
| 弹层（内含于 s05） | 目的地天气 | 写在 `pages/trip-detail/` 内 | s06 |
| 二级页 | 路线与地图 | `pages/route/` | s07 |
| 弹层（内含于 s05） | 添加住宿 | 写在 `pages/trip-detail/` 内 | s08 |

**交付要点**：D1/D2 用白底分段控件；天气条用浅蓝图标 + 品牌蓝温度；路线卡与地图卡统一 18px 圆角；驾车/步行切换与 D1/D2 用同一套分段组件；弹层统一 26px 圆角 + 拖拽把手 + 42% 遮罩。

### py — 行程财务与助手模块（对应设计稿 02 行程入口组后半）

| 类型 | 页面 | 工作目录 | 设计稿屏号 |
|---|---|---|---|
| 二级页 | 预算 | `pages/budget/` | s09 |
| 二级页 | 记一笔 | `pages/expense-edit/` | s10 |
| 二级页 | 费用分摊 | `pages/settlement/` | s11 |
| 二级页 | 旅行助手 | `pages/assistant/` | s12 |

**交付要点**：金额层级为总额 42px / 分类 15px / 明细 14px；「我应收」用浅蓝底强调块；参与者标签为品牌蓝实底白勾；助手页建议卡用 38×38 浅蓝图标容器、卡间距 10px。

### csh — 收藏模块（对应设计稿 03 组）

| 类型 | 页面 | 工作目录 | 设计稿屏号 |
|---|---|---|---|
| Tab 主页面 | 收藏 | `pages/favorites/` | —（已有空白页） |
| 二级页 | 地点详情 | `pages/spot-detail/` | s13 |
| 弹层（内含于 s13） | 加入行程 | 写在 `pages/spot-detail/` 内 | s14 |

**交付要点**：收藏星标与主按钮统一品牌蓝；展示型信息行不带箭头；地点详情字段对齐 `name/city/address/hours/ticket/rating`。

> 原「我的」模块（`pages/profile/**` + `pages/about/**`，s15/s16/s17）已于 2026-12-01 按本预案转给 zxj，csh 不再负责这两个目录。

### zxj — 技术负责人（全局基建 + 后端 + 我的模块）

| 职责 | 范围 |
|---|---|
| 全局基建 | `app.json`、`app.js`、`app.wxss`、`custom-tab-bar/`、`project.config.json`、`sitemap.json` |
| 公共层 | `utils/api.js`、`components/**` |
| 后端 | 仓库内 `server/`（数据库、登录、接口） |
| 我的模块 | `pages/profile/**`（s15 我的 + s16 清缓存弹层）、`pages/about/**`（s17 关于），2026-12-01 从 csh 接手 |
| 路由预注册 | 开工前把下表全部页面路径写入 `app.json`，并建好空白四件套 |
| 合并与发布 | 合并各成员分支、处理冲突、维护 README 与本文档 |

---

## 4. 路由预注册表（zxj 已完成）

17 屏设计稿对应 **16 个独立页面**：其中 s06 / s08 / s14 / s16 是弹层（无独立页），s15「我的」即已有的 Tab 页 `pages/profile/profile`。这 16 个页面已全部注册进 `app.json` 并建好空白四件套（js/json/wxml/wxss 共 64 个文件）。各成员领取后只填自己的目录，**不需要也不允许再改 `app.json`**。

| 屏号 | 页面名称 | 页面路径 | Owner |
|---|---|---|---|
| s01 | 新建行程 | `pages/trip-edit/trip-edit` | yzh |
| s02 | 旅行日历 | `pages/calendar/calendar` | yzh |
| s03 | 出行清单 | `pages/checklist/checklist` | yzh |
| s04 | 备忘录 | `pages/notes/notes` | yzh |
| s05 | 当日计划 | `pages/trip-detail/trip-detail` | ljy |
| s06 | 目的地天气（弹层，无独立页） | 内含于 s05 | ljy |
| s07 | 路线与地图 | `pages/route/route` | ljy |
| s08 | 添加住宿（弹层，无独立页） | 内含于 s05 | ljy |
| s09 | 预算 | `pages/budget/budget` | py |
| s10 | 记一笔 | `pages/expense-edit/expense-edit` | py |
| s11 | 费用分摊 | `pages/settlement/settlement` | py |
| s12 | 旅行助手 | `pages/assistant/assistant` | py |
| s13 | 地点详情 | `pages/spot-detail/spot-detail` | csh |
| s14 | 加入行程（弹层，无独立页） | 内含于 s13 | csh |
| s15 | 我的 | `pages/profile/profile` | zxj（2026-12-01 从 csh 接手） |
| s16 | 清除缓存（弹层，无独立页） | 内含于 s15 | zxj |
| s17 | 关于 Voyage | `pages/about/about` | zxj（2026-12-01 从 csh 接手） |

4 个 Tab 页已存在：`pages/index/index`（yzh）、`pages/trips/trips`（ljy）、`pages/favorites/favorites`（csh）、`pages/profile/profile`（csh）。

---

## 5. 接口协作约定

- `utils/api.js` 由**zxj独占**。其他人只调用，不修改。
- 调用方式：`api.get('/xxx')`、`api.post('/xxx', data)`；后端基地址只写在 `utils/api.js` 的 `BASE_URL`。
- 新接口流程：接口需求发到群里 → zxj在 `server/` 实现 → 在 `utils/api.js` 加封装 → 通知使用方。
- 接口未就绪期间：各人在**自己页面目录内**用本地假数据占位（例如 `pages/budget/mock.js`），不要往 `utils/` 里加文件。
- 本地调试：开发者工具「详情 → 本地设置 → 不校验合法域名」勾上后可调 `http://localhost:3000`；真机/体验版须由 zxj在 mp.weixin.qq.com 配置 HTTPS 合法域名。
- 接口文档放 `docs/api.md`，由 zxj维护。

---

## 6. Git 协作规范（防冲突操作层）

### 分支

- `main` 为唯一主干，**任何人都不要直接向 main 提交**。
- 每人一个长期分支，用代号命名：`dev-yzh`、`dev-ljy`、`dev-py`、`dev-csh`、`dev-zxj`。
- 合并到 main 只能由 zxj 执行。

### 日常操作模板（以 yzh 为例）

```bash
git checkout dev-yzh

# 只提交自己名下的路径，绝不用 git add .
git add pages/index/ pages/trip-edit/ pages/calendar/ pages/checklist/ pages/notes/
git commit -m "feat(index): 完成首页入口与四个二级页布局"

# 推送前先变基，避免无谓冲突
git pull --rebase origin main
git push origin dev-yzh
```

### 提交信息格式

`类型(模块): 一句话说明`，类型用 `feat` / `fix` / `docs` / `style` / `refactor`。

示例：`feat(budget): 完成预算页金额层级与分摊区`

### 硬性禁止

- 禁止 `git add .` / `git add -A`（会误加别人文件和未跟踪资源）。
- 禁止在 `main` 上直接提交或 `push --force`。
- 禁止修改不属于自己的目录，哪怕是"顺手修个样式"。
- 禁止把 `project.private.config.json` 提交（已在 `.gitignore`）。

### 同步节奏

- 每人每天收工前 push 自己的分支。
- zxj每天统一合并一次到 main，并在群里同步合并结果。

---

## 7. 冲突应急处理

| 场景 | 处理方式 |
|---|---|
| 发现自己的文件被别人改了 | 不要覆盖对方改动，立即在群里@对方与 zxj，由 zxj裁定 |
| 需要新增页面路由 | 报zxj，由 zxj改 `app.json`，自己不碰 |
| 需要全局样式 / 公共组件 | 报zxj，由 zxj加，自己页面内先用局部样式 |
| 需要新增接口 | 按第 5 节流程，不直接改 `utils/api.js` |
| 两人都要用同一目录 | 说明第 2 节所有权表，由 zxj重新划分并更新文档 |
| 合并时出现冲突 | 当事人先自查，解决不了由 zxj介入，禁止强行 force push |

---

## 8. 现阶段检查清单（每人收工自测）

- [ ] 只改动了自己名下的文件（`git status` 确认无越界文件）。
- [ ] 页面配色符合品牌蓝 token，未使用旧手账风配色。
- [ ] 页面样式写在自己的 `wxss` 里，未改 `app.wxss`。
- [ ] 未修改 `app.json`；如需新路由已报zxj。
- [ ] 页面有对应的示例数据，接口未就绪时用自己目录内的本地假数据。
- [ ] 分支已 push，提交信息符合格式。

---

## 9. 变更记录

| 日期 | 变更 | 记录人 |
|---|---|---|
| 2026-11-24 | 初版：确立文件独占原则、五人分工、17 屏路由预注册、Git 规范 | zxj |
| 2026-12-01 | 按第 3 节预案将 `pages/profile/**` + `pages/about/**` 从 csh 转给 zxj（文件所有权矩阵、职责表、路由表同步）；zxj 消除 profile.wxss 对 favorites/ 的跨 owner 样式依赖 | zxj |
