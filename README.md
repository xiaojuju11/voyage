# Voyagr 旅行手账 · 旅游规划小程序

原生微信小程序 + Node 后端 + SQLite 数据库，前后端分离、HTTP 通信。AppID 由管理员（郑小君）注册并维护。

## 当前状态（2026-12-02）

- **视觉基准：溪边旅行绘本 · 手账风** —— 米黄纸底 `#FAF5E5`、标题深绿 `#385737`、橄榄绿 `#637349`、楷体标题、胶带/虚线/圆角纸卡 + 手绘插画。完整设计包 44 屏，41 张插画素材在 `images/story/`。
- **16 个页面 + 全部弹层已完成手账风改造（阶段一全部完成）**：4 个 Tab 页 + 12 个二级页，仅改视觉层，JS 逻辑、数据绑定、后端契约零改动。
- **联调状态**：各模块已接真实接口（接口优先、本地兜底），后端在仓库 `server/`，冒烟测试 18/18 通过。
- **团队**：缩编为 2 人（csh + zxj），分工见 [`docs/两人分工TRD.md`](docs/两人分工TRD.md)。

## 技术架构

| 层 | 技术 |
|---|---|
| 小程序端 | 原生 WXML / WXSS / JS（**不使用 Vue 等框架，不经过编译工具链**） |
| 后端 | Node.js（`server/`），Express 风格路由 |
| 数据库 | SQLite（首次启动自动生成种子数据，`server/data/` 不入库） |
| 通信 | HTTP，`utils/api.js` 统一封装，高德地图走后端代理（key 只在后端环境变量） |

## 快速开始

1. 用微信开发者工具导入项目根目录，填写自己的 AppID（本机私有配置 `project.private.config.json` 已在 `.gitignore`）。
2. 启动后端：`cd server && node server.js`（默认 `http://localhost:3000`）。
3. 开发者工具勾选「详情 → 本地设置 → 不校验合法域名」即可连本机后端。
4. 真机 / 体验版需由管理员在 mp.weixin.qq.com 配置 HTTPS 合法域名。

## 仓库与协作

- `origin` → Gitee：https://gitee.com/little-orange-little-orange/travel-planner
- `github` → GitHub：https://github.com/xiaojuju11/voyage
- 每次提交两边都推：`git push origin main` + `git push github main`（推 GitHub 需本机代理 7897 端口开启）。
- 分支规范：main 为主干，csh 用 `dev-csh`，只 `git add 自己目录/`，禁止 `git add .`。

## 文档索引

- [`docs/项目说明与答辩.md`](docs/项目说明与答辩.md) —— **答辩/交付主文档**（架构、数据库 12 表、演示流程、四条作业要求对应、AI 使用说明）
- [`docs/两人分工TRD.md`](docs/两人分工TRD.md) —— 当前唯一权威分工（所有权矩阵 + 任务 + 协作规范）
- [`docs/api.md`](docs/api.md) —— 接口文档
- [`docs/提交指南.md`](docs/提交指南.md) —— Git 提交流程（两人版，双远程）
- [`docs/新队友上手.md`](docs/新队友上手.md) —— csh 上手指南（GitHub clone + 后端连接）
- [`docs/高德地图接入TRD.md`](docs/高德地图接入TRD.md) —— 地图代理方案
- [`SECURITY.md`](SECURITY.md) —— 安全说明

> 历史文档（`docs/分工TRD.md`、`docs/下一阶段任务.md`、`docs/design/voyagr-optimized.html`）已归档，仅作参考，不作实现依据。
