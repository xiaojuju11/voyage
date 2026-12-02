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

## 3. csh 的任务清单（按优先级排序）

**可改目录**：`pages/trips/` `trip-detail/` `route/` `budget/` `expense-edit/` `settlement/` `assistant/` `favorites/` `spot-detail/`（共 9 页）

### A. 财务助手组收尾（先做，工作量最集中）
1. 核对 4 页的 mock 残留（budget/expense-edit/settlement/assistant 各有 2–6 处 `mock.` 引用）：区分"正常离线兜底"和"该删未删"，写操作必须走接口，mock 只允许兜底展示
2. `expense-edit.js`：记一笔失败时保留表单 + 明确报错提示（现在疑似 toast 完表单就清了，需要真机验证）
3. `settlement.js`：分摊结果与刚记的账核对一次金额一致性
4. `assistant.js`：确认输入框 + 发送已可用；接口报错时给友好提示不白屏

### B. 行程组收尾
5. `trips.js`：补"接口失败重试"按钮（任务清单里有，尚未确认完成）
6. `trip-detail/`：时间轴新增表单确认已接 `api.trips.addItem`；住宿增删改走 `api.stays` 离线兜底验证
7. `route/`：`api.amap.config()` 为 false 时的兜底文案检查（现在显示"待估算"）

### C. 收藏组自查
8. `spot-detail/`：s14 加入行程弹层走真实 `api.trips.days` + `addItem`，选真实日期后查数据库确认落库
9. 后端关掉时 9 个页面全部有友好提示，不白屏

### D. 手账风视觉走查（csh 名下 9 页）
10. 对照设计包逐页检查：楷体标题、插画位置、胶带/虚线元素、深绿标题色；发现样式问题先截图发群里，样式问题自己修（wxss 在自己名下），需要改全局 token 的报 zxj

**验收标准**：9 个页面在后端开启/关闭两种状态下都正常；记一笔→预算→分摊全链路金额一致；视觉与设计稿偏差仅限字体回退。

## 4. zxj 的任务清单

### A. 首页组收尾（原 yzh，5 页）
1. 逐页验证接口联调实际效果（index 2 处 / trip-edit 1 处 / calendar 1 处 / checklist 5 处 / notes 4 处 api 调用），补"接口优先、本地兜底、写操作成功后清本地 key"的统一约定
2. `trip-edit.js`：新建行程落库后跳转与行程页刷新链路验证
3. `notes`：备忘天数后端持久化已做（368c816），回归测试跑一遍

### B. 后端部署与真机准备（关键路径）
4. 后端部署公网（或与队友局域网联调过渡），数据库迁移脚本确认
5. mp.weixin.qq.com 配 HTTPS 合法域名，`utils/api.js` 的 `USE_LOCAL` 切换步骤补进 `docs/api.md`
6. 高德 `AMAP_KEY` 环境变量配置到部署环境，route/spot-detail 的高德功能真机可用

### C. 助手接 LLM（可选加分项）
7. `server/` 助手接口接大模型（后端侧改动，不影响 csh 前端调用方式）

### D. 全局与合并
8. csh 提交 `dev-csh` 后审查合并（越界检查 → JS/WXML/WXSS 校验 → 合并 → 双远程推送）
9. 手账风全局层（app.wxss / tabbar / images）的后续调整
10. 期末材料：README 完善截图、接口文档核对、演示流程梳理

## 5. 协作节奏

```
csh: 财务组收尾 → 行程组收尾 → 收藏组自查 → 视觉走查 → dev-csh 提交
                                                        │
zxj: 首页组收尾 + 后端部署 ──────────────────────→ 审查合并 → main → 双远程推送
```

- 建议每天收工前 csh push 一次 `dev-csh`，zxj 合并一次；两个远程都推。
- 跨目录需求（csh 要动全局样式/接口）→ 发群里报 zxj，不直接改。
- 两人都在改动前先 `git pull --rebase origin main`。

## 6. 变更记录

| 日期 | 变更 | 记录人 |
|---|---|---|
| 2026-12-02 | 初版：5 人缩编为 2 人（csh + zxj），重划所有权矩阵；原 yzh 首页组归 zxj，ljy 行程组、py 财务组归 csh | zxj |
