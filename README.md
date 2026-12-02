# travel-planner 旅游规划小程序

5 人团队项目。AppID 由管理员（郑小君）注册并维护，代码通过本 Git 仓库协作。

## 当前状态（2026-11-24）

- **基建完成**：16 页路由预注册、自定义底部导航（首页 / 行程 / 收藏 / 我的，选中态蓝底白图标 + 蓝字）、品牌蓝配色 token、后端与登录态（`utils/api.js`、`utils/auth.js`、仓库内 `server/`）
- **第一阶段 UI 进度**：csh（收藏/我的/地点详情/关于）、py（预算/记一笔/分摊/助手）已交付并合并到 main；yzh、ljy 仍在开发中
- **下一阶段主题：前后端联调**，任务见 [`docs/下一阶段任务.md`](docs/下一阶段任务.md)；接口方法见 [`docs/api.md`](docs/api.md)
- **设计基准（2026-12-02 起）：溪边旅行绘本 · 手账风** —— 米黄纸底 `#FAF5E5`、主绿 `#385737`、橄榄绿 `#637349`、楷体标题、胶带/虚线/圆角纸卡 + 手绘插画。完整设计包 44 屏（SVG 源稿 + 高清 PNG + 41 张插画素材），插画素材已迁入 `images/story/`
- 4 个 Tab 页与 12 个二级页已按手账风改造；全局设计 token 在 `app.wxss`（旧 token 名保留并映射到手账色，兼容各页 `var()` 引用）

> 历史方案（品牌蓝 v2、早期手账说明书、`docs/design/voyagr-optimized.html`）均已废弃，不作实现依据。

## 分工表

**完整分工与防冲突约定见 [`docs/分工TRD.md`](docs/分工TRD.md)，开工前必读；当前阶段任务见 [`docs/下一阶段任务.md`](docs/下一阶段任务.md)；高德地图接入方案见 [`docs/高德地图接入TRD.md`](docs/高德地图接入TRD.md)。**

| 成员 | 负责范围 | 页面目录 |
|---|---|---|
| yzh | 首页 + 首页入口 4 屏（新建行程/日历/清单/备忘录） | `pages/index/`、`pages/trip-edit/`、`pages/calendar/`、`pages/checklist/`、`pages/notes/` |
| ljy | 行程 Tab + 行程主线（当日计划/天气/路线/住宿） | `pages/trips/`、`pages/trip-detail/`、`pages/route/` |
| py | 行程财务与助手（预算/记一笔/分摊/助手） | `pages/budget/`、`pages/expense-edit/`、`pages/settlement/`、`pages/assistant/` |
| csh | 收藏（地点详情/加入行程） | `pages/favorites/`、`pages/spot-detail/` |
| zxj（技术负责人） | 全局基建、后端 API、数据库、合并发布；我的 + 关于（2026-12-01 从 csh 接手） | `app.*`、`custom-tab-bar/`、`utils/api.js`、仓库内 `server/`、`pages/profile/`、`pages/about/` |

**防冲突核心**：一个文件只有一个 owner；`app.json` 的所有二级页路由由 zxj开工前一次性注册好，其他人全程不碰；提交时 `git add` 只加自己的目录，禁止 `git add .`。

## 新成员上手（5 分钟）

1. 安装 [Git](https://git-scm.com) 和微信开发者工具（稳定版）
2. 克隆仓库：`git clone <仓库地址>`
3. 打开微信开发者工具 → 导入项目 → 选择本文件夹（就是 `app.json` 所在目录）
4. AppID：管理员已写进 `project.config.json` 的 `appid` 字段，会随仓库同步，不用自己填；没有权限时先用「测试号」打开
5. 编译能看到底部 4 个 Tab（首页/行程/收藏/我的）且点击能切换高亮即环境正常

## 后端约定（zxj）

- 后端基地址只写在 `utils/api.js` 的 `BASE_URL`，全组通过 `api.get('/xxx')`、`api.post('/xxx')` 调用
- 本地开发调试：开发者工具右上角「详情 → 本地设置 → 不校验合法域名」勾上后，可以请求 `http://localhost:3000`
- 真机/体验版：管理员在 mp.weixin.qq.com「开发管理 → 开发设置 → 服务器域名」把后端 HTTPS 域名加进 request 合法域名（必须是 HTTPS + 备案域名）
- 接口文档放在 `docs/api.md`，接口定一个写一个，全员照文档开发
- 高德地图能力统一走 `api.amap.*`（zxj 在后端代理，key 不落前端）；未配置 key 时自动走本地兜底。契约与分工见 [`docs/高德地图接入TRD.md`](docs/高德地图接入TRD.md)

## Git 约定

**完整提交步骤（每个命令都能照抄）见 [`docs/提交指南.md`](docs/提交指南.md)，收工前必看。**

- 分支：`main` 为主干；每人只在自己的 `dev-<代号>` 分支开发（`dev-yzh`/`dev-ljy`/`dev-py`/`dev-csh`），合并由 zxj 统一做
- **绝对禁止 `git add .`**，只加自己名下目录
- 提交信息格式：`类型(模块): 一句话说明`，例如 `feat(budget): 完成预算页与记一笔`
- push 前先 `git fetch origin`（拉分支）+ `git pull --rebase origin main`（同步主干）
- 四个队友分支已预建，checkout 报错时先 `git fetch origin`
- `project.private.config.json` 已在 `.gitignore` 里，**不要**强制提交

## 目录说明

```
travel-planner/
├── app.js / app.json / app.wxss   全局入口、页面注册、全局配色 token
├── custom-tab-bar/                自定义底部导航（图标为 PNG，选中态蓝底白图标）
├── project.config.json            项目配置（appid 在这里）
├── utils/api.js                   全组共用的后端请求封装
├── images/tabbar/                 导航栏图标（选中/未选中各一色，共 8 张）
└── pages/                         4 个空白 Tab 页（index / trips / favorites / profile）
```
