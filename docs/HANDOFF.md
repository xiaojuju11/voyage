# Voyage（行记）队友对接与后续开发指南

> 本文档面向接手本项目的队友，覆盖**本地跑通、密钥与配置策略、代码规范、接口约定及上线前待办事项**。
> 完整 HTTP 接口定义见 [docs/api.md](./api.md)。

---

## 一、项目当前进度

- **已完成部分**：小程序端 19 个页面与零依赖 Node.js 后端（`node:sqlite` + 55 个 HTTP 接口）均已开发完毕，包含行程/日程、高德地图路线与天气、AI 排程与随行助手、多人记账分摊与还款结算、只读分享与 Canvas 分享海报生成、本地缓存与请求并发优化。
- **待接手完成部分**：
  1. **微信开发者工具 / 真机逐页手点验收**（重点：编辑账目、删除日程/行程、关闭分享、多站 `<map>` 折线、海报导出相册）。
  2. **生产部署与上线切换**（准备 HTTPS 后端域名、配置微信公众平台合法域名与真实登录凭证、切回线上配置）。
  3. **可选加分项**：将分享海报普通二维码升级为小程序码（需真实微信 AppID/AppSecret 调 `wxacode.getUnlimited`）；如后续封面大图增多，可将静态大封面迁移到对象存储 CDN。

---

## 二、密钥与配置：需要找原负责人要吗？

**不需要共享个人密钥，绝大多数让队友自己在本地创建/配置即可；本地零密钥也能直接跑通全流程。**

| 配置项 | 归属位置 | 队友怎么获取 / 处理 | 不配时项目会怎样 |
|---|---|---|---|
| **微信开发登录** (`WX_APPID` / `WX_APPSECRET`) | `server/.env` | **本地联调留空即可**。如需在同一个小程序 AppID 下真机扫码预览，让原管理员在微信公众平台（`mp.weixin.qq.com`）把你的微信号加为**项目成员/开发者**；或先用你自己的测试号。**正式上线时**再填真实 AppID/AppSecret。 | 自动走开发 mock 登录（统一账号 `mock-dev-user`），无需任何凭证即可联调。 |
| **高德 Key** (`AMAP_KEY`) | `server/.env` | **队友自己申请**：登录高德开放平台（`console.amap.com`）创建应用并添加 Key，服务平台选 **「Web服务」**（不要选成微信小程序端 Key）。个人额度独立，不建议复用他人 Key。 | 天气、搜索与高德路线接口返回 503/502，前端自动走本地兜底不白屏。 |
| **大模型 Key** (`LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL`) | `server/.env` | **队友自己申请或留空**：支持任意兼容 OpenAI Chat Completions 的服务（如 DeepSeek、OpenAI）。 | AI 排程自动降级内置 10 城攻略库/模板；随行助手降级规则引擎，演示仍可用。 |
| **JWT 密钥** (`JWT_SECRET`) | `server/.env` | **本地开发不用改**；**部署线上（`NODE_ENV=production`）前必须自己新生成**至少 32 位随机字符串，否则后端拒绝启动。 | `NODE_ENV=development` 下自动使用开发默认值。 |
| **CORS 允许来源** (`CORS_ORIGINS`) | `server/.env` | 本地开发保持 `*`；**生产环境禁止 `*`**，需填写实际域名（多个用逗号分隔）。 | 小程序本身不走浏览器 CORS，仅在生产启动时做安全校验。 |
| **小程序 AppID** | `project.config.json` | 若继续协作同一小程序，保留 `wxe144e2091856c997` 并由管理员加成员权限；若独立演示，可在开发者工具换成自己的测试号或个人 AppID。 | 无权限时仅影响真机预览/上传，不影响模拟器调试。 |

> **安全红线**：`server/.env` 与 `utils/dev-host.local.js` 已在 `.gitignore` 中排除，**严禁把真实密钥、个人微信号凭证或个人 `server/data/*.db` 提交到 Git**。

---

## 三、3 分钟本地启动

### 1. 环境要求
- **Node.js `>= 22.5.0`**（后端使用内置 `node:sqlite`，**无需 `npm install`**）
- **微信开发者工具**（推荐基础库 `3.17.5`）

### 2. 启动后端
```powershell
# 如需配置高德或大模型 Key，先复制模板再填写（可选）
Copy-Item server\.env.example server\.env

cd server
node --no-warnings server.js
# 或 npm start
```
> 注：`server/config.js` 启动时会自动读取 `server/.env`（且系统环境变量优先级更高）。首次启动会自动初始化 `server/data/voyage.db`（WAL 模式）并写入公共景点种子数据；如需重置数据库可执行 `npm run init-db`。

验证后端存活：浏览器或终端访问 `http://localhost:3000/api/health`（返回 `{"code":0,"data":{"status":"up",...}}`）。

### 3. 导入微信开发者工具
1. 在微信开发者工具中导入仓库根目录（含 `project.config.json`）。
2. 打开右上角 **「详情 → 本地设置」**，确认勾选 **「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」**。
3. **编译与代理建议**：
   - 建议关闭编辑器「修改文件时自动编译」，改为按 `Ctrl + B` 手动编译（仓库已关闭热重载 `compileHotReLoad: false` 并开启 `lazyCodeLoading`）。
   - 如果电脑开了代理软件（如 Clash），确保 `localhost`、`127.0.0.1`、`restapi.amap.com` 走直连，否则高德接口可能超时触发 30 秒熔断。

### 4. 真机扫码预览（同一局域网）
1. 电脑终端执行 `ipconfig` 查当前 WLAN IPv4 地址，并确保系统防火墙放行 `3000` 端口。
2. 新建 `utils/dev-host.local.js`（不入库）：
   ```js
   module.exports = 'http://你的局域网IP:3000';
   ```
3. 在开发者工具点 **「预览」**，手机微信扫码后打开右上角菜单启用调试模式。

---

## 四、代码结构与公共约定

```text
travel-planner/
├── app.js / app.json / app.wxss     # 小程序入口、19 个页面路由、手账风全局 CSS 变量
├── custom-tab-bar/                  # 自定义底部 4 Tab（首页/行程/收藏/我的）
├── components/                      # 公共组件：page-head、empty、loading
├── styles/                          # 公共样式与线性 SVG 图标库（shared.wxss、icons.wxss）
├── images/                          # 统一收口的本地插画、Tab 图标与行程配图
├── pages/                           # 主包 4 个 Tab 页（index/trips/favorites/profile）
├── subpages/                        # 分包 15 个二级业务页（已配置 preloadRule 预加载）
├── utils/
│   ├── api.js                       # 统一请求封装：token 注入、401 自动重登、GET 去重与 2.5s 热点缓存
│   ├── auth.js                      # 微信静默登录与本地 token 管理（单飞防并发）
│   ├── trip.js                      # 当前行程挑选规则（进行中→最近即将出发→首条）与跨页缓存清理
│   ├── nav.js                       # 页面跳转防连点锁（navigateTo/switchTab/navigateBack）
│   ├── pool.js                      # 并发控制 mapLimit（避免打满小程序同域名 6 连接上限）
│   ├── date.js / ledger.js / theme.js
└── server/                          # 零依赖 Node.js 后端 + SQLite + 测试集
```

### 接手开发时务必遵守的约束
1. **所有网络请求统一走 `utils/api.js`**，不要在页面里直接写 `wx.request`，否则会绕过鉴权自动重登、并发去重和缓存失效机制。
2. **所有登录态统一走 `utils/auth.js`**，不要在页面里直接调用 `wx.login`。
3. **写操作（增/删/改行程、日程、成员、账目）后务必调用 `invalidateTripCaches(tripId)`**（位于 `utils/trip.js`），避免首页、行程列表、预算页读到旧缓存。
4. **下拉刷新或「重试」按钮如需绕过 2.5 秒内存 GET 缓存**，请调用 `api.clearCache()` 或传 `{ noCache: true }`。
5. **需要并发请求多个高德或详情接口时使用 `utils/pool.js` 的 `mapLimit(..., 2~3)`**，防止占满微信同域名 6 个并发连接导致页面跳转卡顿。
6. **技术栈红线**：小程序端使用原生 WXML/WXSS/JS，服务端保持零第三方 npm 依赖（Node 内置模块 + `node:sqlite`）。

---

## 五、上线前必改清单

发布体验版 / 正式版前，必须完成以下改动：

1. **后端部署与环境变量**（`server/.env` 或服务器进程环境变量）：
   - `NODE_ENV=production`
   - `WX_APPID` 与 `WX_APPSECRET` 填真实小程序凭证
   - `JWT_SECRET` 设为全新的 32 位以上随机字符串
   - `CORS_ORIGINS` 设为真实线上域名（不可为 `*`）
   - 若希望微信扫海报二维码直达网页/小程序，配置 `SHARE_BASE_URL`
2. **前端切换线上地址**（[utils/api.js](../utils/api.js)）：
   - 将 `USE_LOCAL` 改为 `false`
   - 将 `BASE_URL` 改为已备案的真实 `https://` 域名
3. **微信公众平台后台**：
   - 在 **「开发管理 → 开发设置 → 服务器域名」** 的 `request` 合法域名中配置你的后端 HTTPS 域名（高德 key 留在后端代理，无需配置 `restapi.amap.com`）。

---

## 六、常用校验命令

```powershell
# 1. 快速跑前端请求封装测试（< 1 秒）
node --no-warnings server\api-client.test.js

# 2. 跑全部后端与工具单元测试（8 个文件，共 107 项）
Get-ChildItem server\*.test.js | Sort-Object Name | ForEach-Object { node --no-warnings $_.FullName }

# 3. 跑 LLM 分支专项测试（17 项，无需真实 API Key）
node --no-warnings server\llm-test.js

# 4. 跑端到端冒烟测试（124 项，自动起停临时端口 3311 与临时数据库）
node --no-warnings server\run-smoke.js

# 5. 跑前后端全链路测试（需先在 3000 端口启动后端，且本机可连通高德）
node --no-warnings server\chain-test.js
```
