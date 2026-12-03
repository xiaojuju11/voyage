# Voyage 后端接口文档

> Owner：zxj ｜ 状态：**已实现并跑通（39/39 冒烟测试通过）**
> 更新时间：2026-12-03（新增真实 LLM 助手、集中配置校验、结构化日志、就绪检查与优雅停机、输入校验与改删接口）

四个队友**不需要**自己发 `wx.request`，直接用 `utils/api.js` 封装好的方法即可。本文档说明每个方法对应什么接口、返回什么数据。

---

## 1. 启动后端（联调前必做）

后端已并入仓库 `server/`，零依赖（无需 npm install）。在仓库根目录执行：

```bash
cd server
node server.js
# 看到 [voyage-server] 已启动: http://localhost:3000 即可
```

- **Node 版本要求**：≥ 22.5（用了内置 `node:sqlite`）
- **接口基地址**：`http://localhost:3000/api`（模拟器）；同一局域网真机用 `http://<电脑局域网IP>:3000/api`，例如 `http://192.168.14.114:3000/api`（IP 会随网络变化，以本机 `ipconfig` 结果为准）
- **真机配置**：在 `utils/dev-host.local.js` 中导出本机局域网地址，例如 `module.exports = 'http://192.168.14.114:3000';`。该文件已加入 `.gitignore`，每人按自己电脑 IP 填写；没有该文件时自动回退 `localhost`，模拟器不受影响。
- **开发者工具**：右上角「详情 → 本地设置 → 勾选 不校验合法域名」，才能请求上面的 HTTP 地址；真机调试同样要勾
- **健康检查**：`GET /api/health` 只表示进程活着；`GET /api/ready` 会额外检查数据库可用（部署探活建议用后者）
- **请求日志**：每个请求输出一行 JSON 日志，带 `requestId` / method / path / status / 耗时；响应头回传 `X-Request-Id` 便于排障
- **真机 / 体验版**：开发阶段把 `utils/api.js` 的 `HOST` 临时改成电脑局域网 IP；正式体验版需 zxj 在 mp.weixin.qq.com 配置 HTTPS 合法域名，并把 `USE_LOCAL` 改为 `false`

### 环境变量（集中配置，见 `server/.env.example`）
后端所有配置集中在 `server/config.js` 读取，启动时校验合法性，非法值会快速失败并给出人话提示。支持的变量：

| 变量 | 用途 | 默认 | 生产要求 |
|---|---|---|---|
| `NODE_ENV` | 运行环境 | `development` | `production` 时强制校验密钥与 CORS |
| `PORT` | 端口 | `3000` | — |
| `WX_APPID` / `WX_APPSECRET` | 微信真实登录 | 空（mock 登录） | 上线必填 |
| `JWT_SECRET` | token 签名密钥 | 开发固定值 | **必须 ≥32 位随机串**，否则拒绝启动 |
| `AMAP_KEY` | 高德 Web 服务 key | 空（走兜底） | 建议配置 |
| `LLM_API_KEY` | 大模型 key | 空（规则回复） | 可选 |
| `LLM_BASE_URL` / `LLM_MODEL` | OpenAI 兼容地址 / 模型名 | `api.openai.com/v1` / `gpt-4o-mini` | 可选 |
| `LLM_TIMEOUT` | 大模型超时毫秒 | `12000` | 可选 |
| `CORS_ORIGINS` | 允许来源，逗号分隔 | `*` | **禁止 `*`**，须显式列出 |
| `LOG_REQUESTS` | 是否打印请求日志 | `true` | 可选 |

复制 `server/.env.example` 为 `server/.env` 填写真实值（`.env` 已加入 `.gitignore`，绝不入库）。当前后端不自动读取 `.env` 文件，请用 shell 导出后启动，例如 Git Bash：`export JWT_SECRET=xxx && node server.js`。

### 登录模式
- 当前是**开发 mock 模式**（没配微信 AppSecret）：任何 code 都登录为同一个「林川」账号，四人看到同一份数据，方便联调
- 配了 `WX_APPID` / `WX_APPSECRET` 环境变量后自动切换为真实微信登录

---

## 2. 统一约定

**响应格式**（`api.js` 已自动拆包，页面拿到的直接是 `data`）：
```json
{ "code": 0, "data": { ... }, "message": "ok" }
```
- `code = 0` 成功；非 0 为业务错误，`api.js` 会 reject 并带上 `message`
- HTTP 401 表示未登录/token 过期，`api.js` 会清除本地 token 并 reject「登录已过期」

**登录态**：`app.js` 启动时静默登录（`wx.login` → 后端换 token → 存 storage）。页面一般不用管；若确需等待登录完成：
```js
const app = getApp();
if (app.globalData.token) { /* 已登录 */ }
else app.userInfoReadyCallback = user => { /* 登录完成 */ };
```

**调用示例**：
```js
const api = require('../../utils/api');

// 方式 A：用封装好的业务方法（推荐）
api.trips.list().then(trips => this.setData({ trips })).catch(e => wx.showToast({ title: e.message, icon: 'none' }));

// 方式 B：通用方法
api.get('/spots', { city: '贵阳' }).then(list => ...);
api.post('/notes', { title: '提醒', body: '带伞' }).then(...);
```

---

## 3. 接口清单（按负责人分组）

### yzh — 首页 / 新建行程 / 日历 / 清单 / 备忘录

| 功能 | 前端调用 | 后端路由 | 主要参数 / 返回 |
|---|---|---|---|
| 行程列表 | `api.trips.list({status})` | `GET /api/trips` | 可按 `status`=upcoming/ongoing/past 筛选，返回行程数组 |
| 新建行程 | `api.trips.create(data)` | `POST /api/trips` | `title, city, start_date, end_date, transport?, cover?, budget?, status?` |
| 行程详情 | `api.trips.get(id)` | `GET /api/trips/:id` | 单个行程对象 |
| 修改 / 删除 | `api.trips.update(id,d)` / `api.trips.remove(id)` | `PUT/DELETE /api/trips/:id` | — |
| 按天安排 | `api.trips.days(id)` | `GET /api/trips/:id/days` | 每天含 `items[]` 时间轴（s05） |
| 加时间轴项 | `api.trips.addItem(dayId,d)` | `POST /api/days/:id/items` | `time, name(必填), category, note, duration, lat, lng` |
| 改 / 删时间轴项 | `api.trips.updateItem(id,d)` / `.removeItem(id)` | `PUT/DELETE /api/items/:id` | 部分字段更新；改删均校验归属 |
| 清单 | `api.checklist.list(tid)` / `.add(tid,d)` / `.toggle(id,done)` / `.remove(id)` | `GET/POST /api/trips/:id/checklist`、`PUT/DELETE /api/checklist/:id` | `text, done, sort_order`（s03） |
| 备忘录 | `api.notes.list()` / `.add(d)` / `.update(id,d)` / `.remove(id)` | `GET/POST /api/notes`、`PUT/DELETE /api/notes/:id` | `title, body, trip_id?`（s04） |

### ljy — 行程 Tab / 当日计划 / 路线地图

| 功能 | 前端调用 | 后端路由 | 说明 |
|---|---|---|---|
| 行程列表 | `api.trips.list()` | `GET /api/trips` | 我的行程页（横滑大卡 + 过往列表） |
| 当日计划 | `api.trips.days(tripId)` | `GET /api/trips/:id/days` | 返回每天的 `weather/temp/route` 与 `items[]`（s05） |
| 时间轴/地图点 | 同上 `items[]` | — | 每项带 `lat/lng`，可直接喂给地图标记（s07） |
| 加时间轴项 | `api.trips.addItem(dayId,d)` | `POST /api/days/:id/items` | 新增景点/餐饮/交通 |
| 住宿读取 | `api.stays.get(tripId)` | `GET /api/trips/:id/stay` | 返回 `{id,name,address,phone,note,lat,lng,meta}`；未添加时返回 `null`（s08） |
| 住宿保存 | `api.stays.save(tripId,d)` | `PUT /api/trips/:id/stay` | `name` 必填，其余选填；一个行程一条，重复保存覆盖（UPSERT） |
| 住宿删除 | `api.stays.remove(tripId)` | `DELETE /api/trips/:id/stay` | 返回 `{deleted}` |

> ljy 注意：`meta` 由后端生成（例如「贵阳市南明区翠微巷 12 号 · 第 1 晚」），可直接 `setData({ stay })`；原 `model.getStay/saveStay()` 的本地 storage 保留作后端未启动时的兜底。路线耗时走高德 `api.amap.direction/distance`，不需要额外后端接口。

### py — 预算 / 记一笔 / 分摊 / 助手

| 功能 | 前端调用 | 后端路由 | 说明 |
|---|---|---|---|
| 预算总览 | `api.finance.budget(tid)` | `GET /api/trips/:id/budget` | 返回 `{budget, spent, remaining, categories[]}`（s09） |
| 账目明细 | `api.finance.expenses(tid)` | `GET /api/trips/:id/expenses` | 每项含 `payer` 付款人 |
| 记一笔 | `api.finance.addExpense(tid,d)` | `POST /api/trips/:id/expenses` | `category, amount(>0), note?, spent_on?`（s10） |
| 改账目 | `api.finance.updateExpense(id,d)` | `PUT /api/expenses/:id` | 部分字段更新；金额校验 >0 |
| 删除账目 | `api.finance.removeExpense(id)` | `DELETE /api/expenses/:id` | — |
| 费用分摊 | `api.finance.settlement(tid)` | `GET /api/trips/:id/settlement` | 返回 `{details[], summary[]}`，summary 按人汇总（s11） |
| 加分摊 | `api.finance.addSplit(expenseId,d)` | `POST /api/expenses/:id/splits` | `user_id, amount` |
| 助手问答 | `api.assistant.chat(question,tripId)` | `POST /api/assistant/chat` | 返回 `{answer, source}`；`source` = `llm`（真实大模型）/ `rule`（降级规则），见第 9 节 |
| 对话记录 | `api.assistant.messages()` | `GET /api/assistant/messages` | — |

### csh — 收藏 / 我的 / 地点详情 / 关于

| 功能 | 前端调用 | 后端路由 | 说明 |
|---|---|---|---|
| 收藏列表 | `api.spots.favorites()` | `GET /api/favorites` | 含 `spot_name/cover/rating`（Tab 收藏） |
| 加收藏 | `api.spots.addFavorite(d)` | `POST /api/favorites` | `spot_id?, city?, note?` |
| 取消收藏 | `api.spots.removeFavorite(id)` | `DELETE /api/favorites/:id` | — |
| 地点列表/筛选 | `api.spots.list({city,q})` | `GET /api/spots` | 支持 `city` 和关键词 `q` |
| 地点详情 | `api.spots.get(id)` | `GET /api/spots/:id` | `name/city/address/hours/ticket/rating`（s13） |
| 我的资料 | `api.auth.profile()` / `.updateProfile(d)` | `GET/PUT /api/profile` | `nickname, avatar`（s15） |
| 退出登录 | `require('../../utils/auth').logout()` | — | 清本地 token |

> 关于页（s17）和清缓存弹层（s16）是纯前端，不需要接口。

---

## 4. 种子数据（联调时实际看到的内容）

启动后端自动带一份贵阳行程数据，四个队友看到一致：

- **用户**：林川（当前登录）、旅伴（分摊用）
- **行程**：贵阳 · 山城慢游，2026-07-24 ~ 07-27，预算 3200 元
- **每日安排**：3 天，第 1 天有时间轴 4 项（青岩古镇 → 卤猪脚 → 甲秀楼 → 二七路小吃街），带经纬度
- **账目**：4 笔共 1945 元（交通 860 / 住宿 720 / 餐饮 320 / 门票 45），部分已分摊
- **清单**：4 项；**备忘录**：2 条；**收藏**：2 个；**地点库**：4 个
- **住宿**：1 条（甲秀楼附近酒店，贵阳市南明区翠微巷 12 号，带经纬度）

想重置数据：`cd server && npm run init-db`（或 `node db.js --reset`）。

---

## 5. 高德地图代理（zxj 基建，全组共用）

> 状态：**代理层已就绪，key 已配置并实测通过**（2026-11-24）。地点搜索、POI 详情、地理编码、逆地理编码、驾车/步行/骑行路线、距离矩阵均返回真实数据；`GET /api/amap/config` 返回 `configured: true`。
> **注意**：key 目前通过 zxj 本机的 `AMAP_KEY` 环境变量注入（`node server.js` 启动时携带），**没有写进任何文件、没有提交到仓库**。换机器或重启后若未带该环境变量，会自动退回「未配置」状态并走本地兜底，不会白屏。
> 高德属于中国合规地图服务商白名单；key 只放在 `server`，小程序前端不接触 key，也不需要把 `restapi.amap.com` 配进合法域名。

### 5.1 前端调用（不要自己发高德请求）

| 功能 | 前端调用 | 后端路由 | 参数 / 返回 |
|---|---|---|---|
| 可用性检查 | `api.amap.config()` | `GET /api/amap/config` | `{configured: false/true, provider:'amap'}`；页面据此决定是否启用地图功能 |
| POI 搜索 | `api.amap.search(keyword, city, page)` | `GET /api/amap/search` | `keyword` 必填；返回 `{list:[{id,name,address,city,location:{lng,lat},category,tel,cost}], count}` |
| POI 详情 | `api.amap.detail(id)` | `GET /api/amap/detail` | 同上单个对象，额外 `photos[]` |
| 地址→坐标 | `api.amap.geocode(address, city)` | `GET /api/amap/geocode` | 返回 `{location:{lng,lat}, formatted_address, level}` |
| 坐标→地址 | `api.amap.regeo(lng, lat)` | `GET /api/amap/regeo` | 返回 `{formatted_address, addressComponent}` |
| 路线规划 | `api.amap.direction(origin, destination, mode)` | `GET /api/amap/direction` | `origin/destination` 格式 `经度,纬度`；`mode` = `driving`/`walking`/`riding`；返回 `{mode, paths:[{distance,duration,steps[]}]}` |
| 距离矩阵 | `api.amap.distance(origins, destination, mode)` | `GET /api/amap/distance` | `origins` 多个起点用 `\|` 分隔、`destination` 是**单个**终点；`mode` = `driving`/`walking`；返回 `{mode, results:[{distance,duration}]}`；用于替换 ljy 的「步行按驾车估算」 |

**坐标约定**：入参和返回都是 **GCJ-02 火星坐标**，顺序是 **经度在前、纬度在后**。高德和微信 `<map>` 组件坐标系一致，不需要做坐标转换。

### 5.2 申请并配置 key（zxj 一人做，队友不用管）

1. 打开高德开放平台控制台 <https://console.amap.com>，用个人账号完成实名认证。
2. 「应用管理 → 创建新应用」，再点「添加 Key」，**服务平台必须选「Web服务」**（不要选「微信小程序」或「Web端 JS API」）。
3. 复制生成的 key，在仓库的 `server/` 目录设置环境变量后重启后端：
   - PowerShell：`$env:AMAP_KEY="你的key"; node server.js`
   - Git Bash：`AMAP_KEY=你的key node server.js`
   - 想长期生效，就在系统环境变量里新增 `AMAP_KEY`。
4. 启动日志出现「高德代理: 已配置 AMAP_KEY」即成功；也可以请求 `GET /api/amap/config` 看 `configured: true`。

> **严禁**把真实 key 写进代码或提交到仓库。`amap.js` 里保留的是占位符 `Please apply for your own key at the 高德开放平台 and replace this placeholder`；仅在本地临时替换时，提交前务必还原成占位符。
> 服务端已做 5 分钟内存缓存和 8 秒超时，避免浪费个人开发者的调用额度。

### 5.3 未配置时的降级约定

- `/api/amap/config` 永远可用，key 已配时返回 `configured: true`，未配时为 `false`。
- 未配置时其余地图接口返回 `code: 1`，message 为「高德 API key 未配置…」，`api.js` 会 reject。
- 未配置或接口异常时：ljy 的路线页继续用现有 `route/model.js` 估算逻辑；csh 的地点库继续用后端 `/api/spots` 种子数据。**页面不能因此白屏或弹错误框**。
- **当前状态**：zxj 本机的 key 已配好，地图接口返回真实数据；ljy/csh 可按各自阶段切换，切换前仍用 `config()` 做判断以兼容队友本机未配 key 的情况。

---

## 6. 新增接口流程

1. 群里提需求 → zxj 在 `server/routes.js` 实现
2. zxj 在 `utils/api.js` 加封装方法
3. zxj 更新本文档 + 通知使用方

> 任何人不要直接改 `utils/api.js`；有需求报给 zxj。

---

## 7. 排错

| 现象 | 原因 / 处理 |
|---|---|
| 高德接口报「key 未配置」 | 没设 `AMAP_KEY`；按 5.2 申请配置后重启后端（前端无需改） |
| 高德接口报「请求超时」 | 本机网络到 `restapi.amap.com` 不通；页面走本地兜底即可 |
| 请求失败 `errMsg: url not in domain list` | 开发者工具没勾「不校验合法域名」 |
| 401 登录已过期 | 后端重启过或 token 过期，前端重新 `wx.login` 即可（app.js 已处理） |
| 连不上 localhost:3000 | 后端没启动，或手机调 localhost（手机需改用电脑局域网 IP） |
| `node:sqlite` 报错 | Node 版本 < 22.5，升级 Node |
| 数据改乱了 | `node db.js --reset` 恢复种子数据 |
| 启动报「JWT_SECRET 必须…」 | `NODE_ENV=production` 时未配安全密钥，按第 1 节环境变量配置 |
| 启动报「CORS_ORIGINS 禁止 *」 | 生产环境必须显式列出允许来源 |
| 助手回复 `source: rule` | 未配 `LLM_API_KEY` 或大模型调用失败自动降级，功能不受影响；配 key 后变 `llm` |

---

## 8. 真机与体验版上线准备（zxj）

1. **后端部署与环境变量**：
   - 将仓库里的 `server/` 部署到具备公网 HTTPS 域名的服务器（Node >= 22.5）。
   - 必配：`JWT_SECRET`（≥32 位随机串）、`NODE_ENV=production`、`CORS_ORIGINS=https://你的小程序后端域名`（生产禁止 `*`）。
   - 选配：`WX_APPID`、`WX_APPSECRET`（真实微信登录）、`AMAP_KEY`（高德）、`LLM_API_KEY` + `LLM_BASE_URL` + `LLM_MODEL`（真实 AI 助手）。
   - 生产启动前 `config.js` 会校验上述约束，不满足直接拒绝启动并打印原因。
2. **微信小程序后台配置**：
   - 登录微信公众平台 <https://mp.weixin.qq.com> →「开发管理 → 开发设置 → 服务器域名」。
   - 将后端自己的 **HTTPS 域名** 添加到 `request 合法域名`（高德接口由后端代理，**不需要**配置 `restapi.amap.com`）。
3. **前端切换线上地址**：
   - 修改 `utils/api.js`：将 `USE_LOCAL` 改为 `false`，并将 `BASE_URL`（线上分支）改为你的公网 HTTPS 域名。
4. **真机与体验版验收**：
   - 关闭微信开发者工具「不校验合法域名」，真机预览确认登录态、行程、住宿、高德路线/搜索、预算记账均正常。
   - 点击开发者工具「上传」生成体验版，在小程序后台设为体验版并测试。

---

## 9. AI 助手：真实大模型接入与降级（s12）

助手不是写死的 if/else。`server/llm.js` 调用 OpenAI 兼容的 Chat Completions 接口，并把**当前行程的真实数据**作为上下文喂给模型：行程标题/城市/日期、总预算、已花与剩余、分类支出、每日时间轴、最近 5 笔账目。所以问「预算还剩多少」答的是本账号本行程的真实数字，而不是写死的示例。

**配置**（任选一种 OpenAI 兼容服务：OpenAI / DeepSeek / 通义 / 智谱 / 本地 Ollama）：
```bash
export LLM_API_KEY=你的key
export LLM_BASE_URL=https://api.deepseek.com/v1   # 换成对应服务地址
export LLM_MODEL=deepseek-chat                     # 换成对应模型名
node server.js
```
启动日志出现「助手: 已配置大模型」即生效。

**降级保证**（答辩演示不怕断网/没 key）：
- 没配 `LLM_API_KEY`：直接走规则回复，`source: 'rule'`。
- 配了但调用失败/超时（默认 12 秒）：服务端记录错误日志，自动回退规则回复，`source: 'rule'`，用户侧无感。
- 调用成功：`source: 'llm'`。
- 规则回复也从数据库读真实预算和目的地，不写死文案。

**安全**：key 只在服务端环境变量，不下发小程序、不写日志、不入库；请求带超时与失败兜底。这正是作业要求的「合理使用 AI」落点——用 AI 完成真实功能，同时保证可用性。
