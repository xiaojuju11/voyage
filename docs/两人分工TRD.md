# Voyagr 两人分工 TRD（csh + zxj，现阶段权威版）

> 生效时间：2026-12-02。原 5 人版《分工TRD.md》《下一阶段任务.md》的历史任务已基本完成，本文件是当前唯一权威分工文档。
> 分工依据：逐目录核对代码后的实际进度（接口联调基本完成），本阶段主题是**收尾联调 + 手账风视觉走查 + 部署真机 + 期末交付**。

## 1. 模块所有权矩阵（唯一权威表）

| 文件 / 目录 | 唯一 Owner | 说明 |
|---|---|---|
| `app.json` / `app.js` / `app.wxss` / `custom-tab-bar/` / `project.config.json` / `sitemap.json` | **zxj** | 全局基建，csh 只读 |
| `utils/api.js`、`components/` | **zxj** | 新接口需求报 zxj，csh 只调用 |
| `server/`（后端 + 数据库） | **zxj** | csh 不参与 |
| `README.md`、`docs/**` | **zxj** | csh 修订建议发群里 |
| `images/`（含手账素材 images/story/） | **zxj** | 新增素材报 zxj |
| `pages/index/` `trip-edit/` `calendar/` `checklist/` `notes/` | **zxj**（原 yzh） | 首页组，已接接口，待收尾 |
| `pages/trips/` `trip-detail/` `route/` | **csh**（原 ljy） | 行程组，住宿/高德已接，剩收尾 |
| `pages/budget/` `expense-edit/` `settlement/` `assistant/` | **csh**（原 py） | 财务助手组，已接接口，剩收尾 |
| `pages/favorites/` `spot-detail/` | **csh**（自有） | 收藏组 |
| `pages/profile/` `about/` | **zxj** | 已完成 |

> 总量：csh 9 个页面（行程组收尾较轻 + 财务组收尾较轻 + 自己的收藏组），zxj 全局 + 后端 + 首页组 5 页 + 我的/关于。首页组是接口改造工作量最大的一组，由技术负责人承接。

## 2. Git 协作（两人版）

- `main` = 主干，zxj 直接维护（自己是管理员）；csh 用 `dev-csh` 分支，提交后报 zxj 合并。
- 每人只 `git add 自己名下目录/`，**仍然禁止 `git add .` / `git add -A`**（防误加对方文件）。
- 提交信息格式不变：`feat(模块): 说明` / `fix(模块): 说明`。
- 远程双备份：`origin` = Gitee，`github` = GitHub（github.com/xiaojuju11/voyage）。推送 GitHub 前确保本机代理（127.0.0.1:7897）开着：
  ```bash
  git push origin main      # Gitee
  git push github main      # GitHub
  ```
- csh 首次上手：`git clone https://github.com/xiaojuju11/voyage.git`（或 Gitee 地址），然后 `git checkout -b dev-csh`。

## 3. 任务清单（2026-12-02 重排：阶段一 = 前端手账风完成，最高优先级）

> 优先级调整：原"部署真机"等任务延后，**两人先把新设计稿（旅行手账-完整设计包，44 屏）的前端全部做完**。当前改造进度：4 个 Tab 页完整重排 ✅；trip-edit/calendar/checklist/notes/budget/assistant 有页头+覆盖 ✅；**trip-detail/route/expense-edit/settlement/spot-detail/about 仅配色覆盖，未按设计稿重排**；各页弹层（mask/sheet）待手账风化。

### 阶段一 · zxj（已完成 2026-12-02）
1. ✅ about 页按设计稿重排（插画横幅+胶带+信息卡）
2. ✅ trip-edit/calendar/checklist/notes 深化：页角插画、空态插画、胶带效果、弹层手账风
3. ✅ profile 清缓存弹层手账风（此前已完成）
4. 收尾：全局走查 4 个 Tab 页与 5 个二级页的衔接观感，微调间距

### 阶段一 · csh（待做，9 页中 5 页需重排 + 弹层）
按优先级：
1. **expense-edit 重排**：记一笔表单按设计稿 s10（金额大字 42px、分类胶囊、暖白纸卡+胶带），保存弹层手账风
2. **settlement 重排**：分摊结果页 s11（"我应收"橄榄绿强调块、转账列表虚线分隔）
3. **trip-detail 重排**：当日计划 s05 + 天气弹层 s06 + 住宿弹层 s08（分段控件、时间轴虚线、弹层 26px 圆角+拖拽把手）
4. **route 重排**：路线地图 s07（路线卡/地图卡 18px 圆角、驾车/步行分段组件）
5. **spot-detail 重排**：地点详情 s13 + 加入行程弹层 s14（甲秀楼/青岩等绘本插画头图已在 images/story/）
6. budget/assistant 深化：已有页头，补胶带、空态插画、弹层手账风（参照 checklist/notes 的做法）
7. favorites 视觉走查：已有绿框相片卡，检查空态

**参照实现**：checklist/notes 是阶段一深化的标准样板（页角 hand-corner、空态 empty-illust、弹层 sheet 手账风、胶带 ::before），csh 照抄这套类名和写法即可，素材都在 `/images/story/`。

**阶段一验收**：16 页 + 全部弹层均为手账风；无品牌蓝残留；后端关闭时各页不白屏。

### 阶段二（阶段一验收后启动）
- zxj：后端部署公网 + 合法域名 + 高德 key 配置 + 助手接 LLM
- csh：真机走查自己名下页面
- 共同：期末材料（README 截图、演示流程）

## 4. 协作节奏

```
csh: 财务组收尾 → 行程组收尾 → 收藏组自查 → 视觉走查 → dev-csh 提交
                                                        │
zxj: 首页组收尾 + 后端部署 ──────────────────────→ 审查合并 → main → 双远程推送
```

- 建议每天收工前 csh push 一次 `dev-csh`，zxj 合并一次；两个远程都推。
- 跨目录需求（csh 要动全局样式/接口）→ 发群里报 zxj，不直接改。
- 两人都在改动前先 `git pull --rebase origin main`。

## 5. 变更记录

| 日期 | 变更 | 记录人 |
|---|---|---|
| 2026-12-02 | 初版：5 人缩编为 2 人（csh + zxj），重划所有权矩阵；原 yzh 首页组归 zxj，ljy 行程组、py 财务组归 csh | zxj |
