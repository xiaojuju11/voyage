# Voyage 后端接口文档

> Owner：zxj ｜ 状态：**已实现并跑通（124/124 冒烟 + 18/18 全链路测试通过）**
> 更新时间：2026-12-07
> 本文与 `server/routes.js`（67 条业务路由）+ `server/server.js`（2 个系统端点）严格对应，共 **69 个 HTTP 端点**。
> 小程序端不需要自己发 `wx.request`，统一用 `utils/api.js` 封装好的方法；本文说明每个方法打到的接口、参数、返回与错误。

---

## 1. 快速开始

### 1.1 启动

```bash
cd server
node --no-warnings server.js
# 输出 [voyage-server] 已启动: http://localhost:3000
```

- **零依赖**：只用 Node 内置 `http` + `node:sqlite`，无需 `npm install`，也没有 Express。
- **Node ≥ 22.5**（内置 `node:sqlite`）。
- 接口基地址 `http://localhost:3000/api`。
- 启动日志会打印一行 JSON，只显示「是否配置」，**绝不打印密钥**：
  `{"ts":"...","level":"info","msg":"server started","env":"development","port":3000,"mockLogin":true,"amap":true,"llm":false,"cors":"*"}`

### 1.2 验证服务

| 端点 | 需登录 | 说明 |
|---|---|---|
| `GET /api/health` | 否 | 只表示进程活着，返回 `{status:'up', mockLogin, time}` |
| `GET /api/ready` | 否 | 额外检查数据库可用，返回 `{ready:true}`；不可用返回 HTTP 503 |

部署探活建议用 `/api/ready`。每个响应都带 `X-Request-Id` 响应头，服务端同时输出一行 JSON 请求日志（`requestId` / method / path / status / 耗时 ms），排障时按 requestId 串联。

### 1.3 环境变量

所有配置集中在 `server/config.js` 读取并在**启动时校验**，非法值直接拒绝启动并打印原因。清单见 `server/.env.example`（只有占位值，可入库）。

| 变量 | 用途 | 默认值 | 生产约束 |
|---|---|---|---|
| `NODE_ENV` | 运行环境 | `development` | `production` 时启用下面两条强制校验 |
| `PORT` | 端口 | `3000` | 1~65535 |
| `WX_APPID` / `WX_APPSECRET` | 微信真实登录 | 空 = 开发 mock 登录 | 上线必填 |
| `JWT_SECRET` | token 签名密钥 | 开发固定值 | **必须 ≥ 32 位随机串**，否则拒绝启动 |
| `TOKEN_TTL` | token 有效期（秒） | `604800`（7 天） | 60 ~ 2592000 |
| `AMAP_KEY` | 高德 Web 服务 key | 空 = 地图走兜底 | 建议配置 |
| `SHARE_BASE_URL` | 海报二维码里编码的地址前缀 | 空 = 二维码内容为分享码 | 配了扫码可直达只读页 |
| `LLM_API_KEY` | 大模型 key | 空 = 助手走规则回复 | 可选 |
| `LLM_BASE_URL` | OpenAI 兼容地址 | `https://api.openai.com/v1` | 可选 |
| `LLM_MODEL` | 模型名 | `gpt-4o-mini` | 可选 |
| `LLM_TIMEOUT` | 大模型超时毫秒 | `12000` | 1000 ~ 120000 |
| `CORS_ORIGINS` | 允许来源，逗号分隔 | `*` | **生产禁止 `*`**，须显式列出 |
| `LOG_REQUESTS` | 是否打印请求日志 | `true` | 可选 |
| `DB_PATH` | 数据库路径 | `server/data/voyage.db` | 可选 |

复制 `server/.env.example` 为 `server/.env` 填写真实值；`.env` 已加入 `.gitignore`，**绝不入库**。当前后端不自动读取 `.env` 文件，请用 shell 导出后启动：

```bash
# Git Bash
export JWT_SECRET=一个至少32位的随机串 && export AMAP_KEY=你的key && node server.js
# PowerShell
$env:JWT_SECRET="..."; $env:AMAP_KEY="..."; node server.js
```

### 1.4 登录模式

- **开发 mock（默认）**：没配 `WX_APPSECRET`，任何 `code` 都登录为同一个「林川」账号，队友看到同一份数据，方便联调。
- **真实微信登录**：配了 `WX_APPID` + `WX_APPSECRET` 后，后端用 `code2session` 换 openid，签发 7 天 token。
- 小程序侧 `app.js` 启动时静默登录（`wx.login` → 后端换 token → 存 storage），页面一般不用管。

---

## 2. 统一约定

### 2.1 响应格式

```json
{ "code": 0, "data": { }, "message": "ok" }
```

- `code = 0` 成功，`data` 为业务数据；`utils/api.js` 已自动拆包，页面拿到的直接是 `data`。
- `code ≠ 0` 为失败，`message` 是可直接展示给用户的中文文案；`api.js` 会 `reject(new Error(message))`。
- **`code` 与 HTTP 状态码保持一致**（成功时 `code=0`、HTTP 200）。

### 2.2 HTTP 状态码与错误码

| HTTP | code | message 示例 | 触发场景 |
|---|---|---|---|
| 200 | 0 | `ok` | 成功 |
| 400 | 400 | `金额必须大于 0`、`缺少 question`、`无权操作该行程数据` | 参数校验失败、业务规则拒绝、越权 |
| 401 | 401 | `未登录或 token 已过期` | 受保护接口缺 token / token 失效 |
| 404 | 404 | `接口不存在: /api/xxx` | 路径或方法不匹配 |
| 500 | 500 | `服务器内部错误，请稍后重试` | 未知异常（内部细节只写服务端日志，不回传客户端） |
| 503 | 503 | `依赖未就绪` | `/api/ready` 数据库不可用 |
| 204 | — | 无响应体 | `OPTIONS` 预检 |

业务错误会把具体中文提示原样返回；未知异常一律换成通用文案，避免把 SQL、路径等内部信息泄漏出去。

### 2.3 鉴权

- 除 `/api/auth/login`、`/api/health`、`/api/ready` 外，**所有接口都需要登录**。
- 请求头：`Authorization: Bearer <token>`（也兼容 `?token=` 供图片等场景）。
- token 由 `server/auth.js` 用 HMAC-SHA256 签发，格式 `base64url(payload).base64url(signature)`，含 `uid` 与 `exp`。
- 401 时 `api.js` 会清除本地 token 并 reject「登录已过期，请重新登录」。

### 2.4 参数传递与校验

- `POST` / `PUT`：JSON 请求体（`Content-Type: application/json`），超过 1 MB 或非合法 JSON 会被拒。
- `GET`：query 参数。
- 路径中的 `:id` 均为正整数，正则 `(\d+)` 匹配。
- 后端在边界处统一校验，绝不信任客户端：

| 规则 | 说明 |
|---|---|
| `requiredText(v, label, max)` | 去空格后非空，最长 200 字（标题 100、分类 50、昵称 30） |
| `positiveAmount(v)` | 先 `Number()` 转换，必须是**有限正数**，四舍五入保留 2 位小数；拒绝 0、负数、NaN、Infinity、空串与无法转数字的值（数字字符串如 `"120"` 会被正常转换为 120） |
| `validDate(v)` | 必须 `YYYY-MM-DD` 且可被解析 |
| 日期顺序 | `end_date` 不能早于 `start_date` |
| 归属校验 | `assertTripOwner` / `assertExpenseOwner` / `assertChecklistOwner` / `assertDayItemOwner`，沿 `trip_id`/`day_id` 回溯到 `trips.user_id`，防止猜 id 操作他人数据 |
| 分摊去重 | `addSplit` 的 `trip_id` 由账目反查，不信任客户端传值 |

#### 列表分页

`GET /api/spots`、`GET /api/favorites`、`GET /api/trips/:id/expenses` 支持 `limit` + `offset`：

| 参数 | 默认 | 说明 |
|---|---|---|
| `limit` | 不限 | 每页条数，1~100，超出上限按 100 处理；**不传则不截断**，返回全部 |
| `offset` | 0 | 跳过条数 |

响应统一为：

```json
{ "code": 0, "data": { "list": [], "total": 42, "limit": 20, "offset": 0, "hasMore": true } }
```

- `total` 是过滤条件下的总条数（不是当前页条数）。
- `hasMore = offset + list.length < total`，前端据此决定是否显示「加载更多」。
- 排序都带稳定的次级键（`id`），避免 `rating` / `created_at` 相同的行在翻页时重复或漏掉。

### 2.5 调用示例

```js
const api = require('../../utils/api');

// 推荐：业务方法
api.trips.list({ status: 'upcoming' })
  .then(trips => this.setData({ trips }))
  .catch(e => wx.showToast({ title: e.message, icon: 'none' }));

// 通用方法
api.get('/spots', { city: '贵阳' });
api.post('/notes', { title: '提醒', body: '带伞' });
```

---

## 3. 接口总览（69 个端点）

| # | 方法 | 路径 | 需登录 | 用途 |
|---|---|---|---|---|
| 1 | GET | `/api/health` | 否 | 健康检查 |
| 2 | GET | `/api/ready` | 否 | 就绪检查（含数据库） |
| 3 | POST | `/api/auth/login` | 否 | 登录换 token |
| 4 | GET | `/api/share/:code` | 否 | 只读分享快照（免登录、脱敏） |
| 5 | GET | `/api/share/:code/qr` | 否 | 海报二维码点阵（免登录） |
| 6 | GET | `/api/profile` | 是 | 我的资料 |
| 7 | PUT | `/api/profile` | 是 | 修改资料 |
| 8 | GET | `/api/trips` | 是 | 行程列表 |
| 9 | POST | `/api/trips` | 是 | 新建行程 |
| 10 | GET | `/api/trips/:id` | 是 | 行程详情 |
| 11 | PUT | `/api/trips/:id` | 是 | 修改行程 |
| 12 | DELETE | `/api/trips/:id` | 是 | 删除行程 |
| 13 | GET | `/api/trips/:id/days` | 是 | 每日安排（含时间轴） |
| 14 | GET | `/api/trips/:id/members` | 是 | 行程成员（分摊参与人） |
| 15 | POST | `/api/trips/:id/members` | 是 | 添加行程旅伴 |
| 16 | DELETE | `/api/trips/:id/members/:uid` | 是 | 移除未记账旅伴 |
| 17 | POST | `/api/trips/:id/share` | 是 | 开启只读分享 |
| 18 | DELETE | `/api/trips/:id/share` | 是 | 关闭分享（旧链接立即失效） |
| 19 | GET | `/api/trips/:id/stay` | 是 | 读取住宿 |
| 20 | PUT | `/api/trips/:id/stay` | 是 | 保存住宿（UPSERT） |
| 21 | DELETE | `/api/trips/:id/stay` | 是 | 删除住宿 |
| 22 | GET | `/api/days/:id/items` | 是 | 某天时间轴条目 |
| 23 | POST | `/api/days/:id/items` | 是 | 新增时间轴条目 |
| 24 | PUT | `/api/days/:id/order` | 是 | 保存当天安排手动排序 |
| 25 | POST | `/api/days/:id/reorder` | 是 | 一键优化当天路线顺序 |
| 26 | PUT | `/api/items/:id` | 是 | 修改时间轴条目 |
| 27 | DELETE | `/api/items/:id` | 是 | 删除时间轴条目 |
| 28 | GET | `/api/spots` | 是 | 地点列表/搜索 |
| 29 | GET | `/api/spots/:id` | 是 | 地点详情 |
| 30 | POST | `/api/spots/import` | 是 | 从高德批量补充本城景点 |
| 31 | GET | `/api/favorites` | 是 | 收藏列表 |
| 32 | POST | `/api/favorites` | 是 | 加收藏 |
| 33 | DELETE | `/api/favorites/:id` | 是 | 取消收藏 |
| 34 | GET | `/api/trips/:id/budget` | 是 | 预算总览 |
| 35 | GET | `/api/trips/:id/expenses` | 是 | 账目明细 |
| 36 | POST | `/api/trips/:id/expenses` | 是 | 记一笔 |
| 37 | GET | `/api/expenses/:id` | 是 | 账目详情（编辑回填） |
| 38 | PUT | `/api/expenses/:id` | 是 | 修改账目 |
| 39 | DELETE | `/api/expenses/:id` | 是 | 删除账目 |
| 40 | GET | `/api/trips/:id/settlement` | 是 | 费用分摊汇总 |
| 41 | GET | `/api/trips/:id/settlement/plan` | 是 | 结算方案（谁转给谁 + 已还款） |
| 42 | POST | `/api/trips/:id/settlement/pay` | 是 | 登记还款（冲抵净额） |
| 43 | DELETE | `/api/trips/:id/settlement/payments/:pid` | 是 | 撤销还款记录 |
| 44 | POST | `/api/expenses/:id/splits` | 是 | 新增分摊 |
| 45 | POST | `/api/expenses/:id/splits/auto` | 是 | 按方式自动重分摊 |
| 46 | GET | `/api/trips/:id/checklist` | 是 | 出行清单 |
| 47 | POST | `/api/trips/:id/checklist` | 是 | 新增清单项 |
| 48 | POST | `/api/trips/:id/checklist/template` | 是 | 套用出行清单模板 |
| 49 | PUT | `/api/checklist/:id` | 是 | 勾选/改清单项 |
| 50 | DELETE | `/api/checklist/:id` | 是 | 删除清单项 |
| 51 | GET | `/api/notes` | 是 | 备忘录列表 |
| 52 | POST | `/api/notes` | 是 | 新增备忘录 |
| 53 | PUT | `/api/notes/:id` | 是 | 修改备忘录 |
| 54 | DELETE | `/api/notes/:id` | 是 | 删除备忘录 |
| 55 | POST | `/api/assistant/chat` | 是 | AI 助手问答 |
| 56 | GET | `/api/assistant/messages` | 是 | 助手对话记录（可选 `trip_id`） |
| 57 | DELETE | `/api/assistant/messages` | 是 | 清空助手对话（可选 `trip_id`） |
| 58 | POST | `/api/trips/:id/ai-plan` | 是 | AI 生成行程草稿（预览） |
| 59 | POST | `/api/trips/:id/ai-plan/apply` | 是 | 把草稿导入时间轴 |
| 60 | POST | `/api/planner/quick` | 是 | 快速规划：城市+天数直接出路线（免建行程） |
| 61 | GET | `/api/planner/cities` | 是 | 内置攻略城市列表 |
| 62 | GET | `/api/amap/config` | 是 | 高德 key 可用性 |
| 63 | GET | `/api/amap/search` | 是 | POI 关键词搜索 |
| 64 | GET | `/api/amap/detail` | 是 | POI 详情 |
| 65 | GET | `/api/amap/geocode` | 是 | 地址 → 坐标 |
| 66 | GET | `/api/amap/regeo` | 是 | 坐标 → 地址 |
| 67 | GET | `/api/amap/direction` | 是 | 路线规划 |
| 68 | GET | `/api/amap/distance` | 是 | 距离矩阵 |
| 69 | GET | `/api/amap/weather` | 是 | 城市天气（实况+4 天预报） |

---

## 4. 接口详解

### 4.1 系统与认证

**POST `/api/auth/login`**（免登录）

请求体：`{ "code": "wx.login 返回的 code" }`

响应：
```json
{
  "code": 0,
  "data": {
    "token": "eyJ1aWQi...",
    "user": { "id": 1, "nickname": "林川", "avatar": "" },
    "mock": true,
    "mockMode": true
  },
  "message": "ok"
}
```
错误：`缺少 code`（400）、`微信登录失败: ...`（400，真实模式）。

**GET `/api/profile`** → `{ id, nickname, avatar, created_at }`

**PUT `/api/profile`** 请求体（均为选填，只更新传入字段）：
`{ "nickname": "新昵称", "avatar": "" }`
- 昵称去空格后非空、最长 30 字；avatar 最长 1000 字。
- 响应同 `GET /api/profile`。

---

### 4.2 行程

**GET `/api/trips`** — query 可选 `status` = `upcoming` / `ongoing` / `past`。返回行程对象数组，按 `start_date` 倒序。

**POST `/api/trips`** 请求体：

| 字段 | 必填 | 说明 |
|---|---|---|
| `title` | 是 | 行程标题，≤100 字 |
| `city` | 是 | 目的地，≤100 字 |
| `start_date` | 是 | `YYYY-MM-DD` |
| `end_date` | 是 | `YYYY-MM-DD`，不能早于开始 |
| `transport` | 否 | 交通方式 |
| `cover` | 否 | 封面图 |
| `budget` | 否 | 预算，**不能为负数**，默认 0 |
| `status` | 否 | 默认 `upcoming` |
| `lat` / `lng` | 否 | 目的地坐标（高德地理编码得到） |

错误示例：`缺少行程标题`、`开始日期格式应为 YYYY-MM-DD`、`结束日期不能早于开始日期`、`预算不能为负数`。

**GET `/api/trips/:id`** → 单个行程；非本人或不存在 → `行程不存在`（400）。

**PUT `/api/trips/:id`** — 部分字段更新，合并现有数据后按同一套规则校验；仅在 `start_date`/`end_date` 实际变化时同步重算 `trip_days`，不误删未改日期时的已有安排。响应为更新后的行程。

**DELETE `/api/trips/:id`** → `{ "deleted": true }`；级联删除该行程下所有天数、账目、清单、住宿、旅伴、分摊与还款记录。

**GET `/api/trips/:id/members`** → 本行程参与人：

```json
[{ "id": 1, "nickname": "林川", "is_owner": true, "is_me": true },
 { "id": 2, "nickname": "旅伴", "is_owner": false, "is_me": false }]
```

范围是「本人 ∪ `trip_members` 旅伴 ∪ 付过款的人 ∪ 被分摊过的人 ∪ 还款往来成员」，不会暴露全站用户；记账页的垫付人与分摊人选择器用的就是它。

**POST `/api/trips/:id/members`** — 添加行程旅伴，请求体 `{ "nickname": "阿泽" }`（≤30 字）；重名返回 409。返回 `{ "member": { ... }, "members": [ ... ] }`。
**DELETE `/api/trips/:id/members/:uid`** — 移除未涉及任何账目/分摊/还款的旅伴（行程创建者不可移除，已记账成员禁止移除返回 400）；返回更新后的 `members[]`。

**GET `/api/trips/:id/days`** → 按 `day_index` 升序，每天对象含 `items[]`：

```json
[
  {
    "id": 1, "trip_id": 1, "day_index": 1, "date": "2026-07-24",
    "weather": "多云", "temp": "22~28℃", "route": "青岩古镇 → 甲秀楼",
    "items": [
      { "id": 1, "day_id": 1, "time": "09:00", "name": "青岩古镇",
        "category": "景点", "note": "西门进，先逛背街", "duration": "2.5h",
        "lat": 26.35, "lng": 106.66, "sort_order": 1 }
    ]
  }
]
```

---

### 4.3 每日安排与时间轴

**GET `/api/days/:id/items`** → 该天条目数组，按 `sort_order` 升序；会校验 `day_id` 归属。

**POST `/api/days/:id/items`** 请求体：

| 字段 | 必填 | 说明 |
|---|---|---|
| `name` | 是 | 安排名称，≤100 字 |
| `time` | 否 | 如 `09:00` |
| `category` | 否 | 景点 / 餐饮 / 交通 / 住宿 |
| `note` / `duration` | 否 | 备注、时长 |
| `lat` / `lng` | 否 | 坐标，喂给地图标记 |
| `sort_order` | 否 | 默认排到末尾（`MAX(sort_order)+1`） |

**PUT `/api/items/:id`** — 部分更新（同上字段），校验归属。
**DELETE `/api/items/:id`** → `{ "deleted": true }`，校验归属。

**PUT `/api/days/:id/order`** — 保存当天安排的手动排序，请求体 `{ "item_ids": [3, 1, 2] }`（均为当天有效条目 id，漏传条目按原序追加末尾）；在事务内更新 `sort_order` 并返回 `{ "items": [ ... ] }`。

**POST `/api/days/:id/reorder`** — 一键优化当天路线顺序，无请求体。

用最近邻 + 2-opt 重排该天所有条目，**只改 `sort_order`，不改时间、名称、坐标**：
- 第 1 个有坐标的条目固定为出发点（通常是酒店或车站），只优化它之后的顺序；
- 没有坐标的条目原样沉到最后，保持彼此相对顺序，不会被丢掉；
- 少于 3 个有坐标的条目时不做调整（两点之间只有一种走法）；
- 排序是确定性的，同样的输入永远得到同样的顺序，重复调用不会来回跳（幂等）。

响应：

```json
{
  "items": [ ... 重排后的条目，按新 sort_order 升序 ... ],
  "before": 68.22, "after": 42.85, "saved": 25.37,
  "changed": true, "positioned": 5, "skipped": 0
}
```

`before` / `after` 是该天路线的总里程（公里，相邻两点直线距离之和，不含回程）；
`saved = max(0, before - after)`。当天不存在 → `当天不存在`（404）；非本人行程 → 403。
算法实现见 `server/route-order.js`，单测 `node server/route-order.test.js`（30 项）。

前端方法：`api.trips.addItem(dayId, data)` / `api.trips.updateItem(itemId, data)` / `api.trips.removeItem(itemId)` / `api.trips.saveDayOrder(dayId, itemIds)` / `api.trips.reorderDay(dayId)`。

---

### 4.4 住宿（一个行程一条，UPSERT）

**GET `/api/trips/:id/stay`** → 无记录时返回 `null`；有记录时：

```json
{
  "id": 1, "trip_id": 1, "name": "甲秀楼附近酒店",
  "address": "贵阳市南明区翠微巷 12 号", "phone": "0851-85801234",
  "note": "近地铁，步行到甲秀楼 5 分钟", "lat": 26.5729, "lng": 106.7042,
  "created_at": "...", "updated_at": "...",
  "meta": "贵阳市南明区翠微巷 12 号 · 第 1 晚"
}
```
`meta` 由后端按 address / city 生成，可直接 `setData({ stay })`。

**PUT `/api/trips/:id/stay`** 请求体：`name` 必填，其余 `address` / `phone` / `note` / `lat` / `lng` 选填。重复保存覆盖同一条（`ON CONFLICT(trip_id) DO UPDATE`）。错误：`缺少 name`。

**DELETE `/api/trips/:id/stay`** → `{ "deleted": true|false }`。

---

### 4.5 地点与收藏

**GET `/api/spots`** — query 可选 `city`（精确匹配）、`q`（名称/城市/分类模糊匹配，下推到 SQL）、`limit`/`offset`（分页）。按 `rating` 倒序、`id` 升序兜底。返回分页结构，见 2.4「列表分页」。

**GET `/api/spots/:id`** → 单个地点；不存在 → `地点不存在`（404）。

**POST `/api/spots/import`** 请求体 `{ "city": "贵阳", "keyword": "景点" }`

调高德 POI 搜索并把结果写进本地 `spots`，同名同城自动跳过，返回 `{ city, scanned, added }`。
用于把「地点库」从 4 条种子数据扩到几十条真实地点；收藏页点「补充本城景点」即可触发。

**GET `/api/favorites`** → 分页结构，`list` 每项联表补齐 `spot_name` / `spot_category` / `cover` / `rating`，按 `created_at` 倒序、`id` 倒序兜底。

**POST `/api/favorites`** 请求体：`{ "spot_id": 1, "city": "贵阳", "note": "古镇背街很出片" }`
- `spot_id` 若提供必须是库里真实存在的地点，否则 `地点不存在`（400）。
- 同一地点不重复收藏，否则 `该地点已收藏`（400）。
- 响应为新插入的收藏行。

**DELETE `/api/favorites/:id`** → `{ "deleted": true }`；只能删本人的。

---

### 4.6 预算与账目

**GET `/api/trips/:id/budget`**

```json
{
  "budget": 3200, "spent": 1945, "remaining": 1255,
  "categories": [
    { "category": "交通", "total": 860, "count": 1 },
    { "category": "住宿", "total": 720, "count": 1 }
  ]
}
```

**GET `/api/trips/:id/expenses`** → 分页结构，`list` 每项含 `payer`（付款人昵称），按 `spent_on` 与 `id` 倒序。预算页首屏取 20 条，点「加载更多」按 `offset` 续拉。

**POST `/api/trips/:id/expenses`** 请求体：

| 字段 | 必填 | 说明 |
|---|---|---|
| `category` | 是 | 交通/住宿/餐饮/门票/购物/其他，≤50 字 |
| `amount` | 是 | **必须 > 0 且为有限数字**，保留 2 位小数 |
| `note` | 否 | 备注 |
| `spent_on` | 否 | `YYYY-MM-DD`，默认今天 |
| `payer_id` | 否 | 实际垫付人 id（须为本行程成员），默认当前登录用户 |
| `split_type` | 否 | `equal` 均摊 / `by_head` 按人头 / `by_share` 按份额 / `by_custom` 自定义金额 / `none` 付款人自付（默认 `none`） |
| `participants` | 否 | 分摊人数组，`[{ "user_id": 1, "share": 3, "amount": 60 }]`；按份额看 `share`，自定义看 `amount` |
| `participant_ids` + `participant_shares` / `participant_amounts` | 否 | 兼容写法：`participant_ids: [1,2]` 配 `participant_shares: { "1": 3, "2": 1 }` 或 `participant_amounts: { "1": 60, "2": 40 }` |

账目与分摊在**同一事务**内写入：分摊失败则账目回滚，不会出现「账记了、分摊没写」的中间态。
分摊精度由 `server/settlement-calc.js` 保证，100 元 3 人均摊为 33.34/33.33/33.33；
按份额用最大余额法，自定义金额必须**合计等于总额**，否则返回 400。

错误：`金额必须大于 0`、`缺少分类`、`消费日期格式应为 YYYY-MM-DD`、
`分摊人不在本次行程中`、`分摊份额必须大于 0`、`自定义金额合计 90 与总额 100 不一致`。

**GET `/api/expenses/:id`** — 单笔账目详情，编辑页回填用。返回：

```json
{
  "id": 12, "trip_id": 3, "category": "餐饮", "amount": 200,
  "note": "晚餐", "spent_on": "2026-12-20", "payer_id": 1,
  "split_type": "equal",
  "participants": [
    { "user_id": 1, "share": 1, "amount": 100 },
    { "user_id": 2, "share": 1, "amount": 100 }
  ]
}
```

只回本人行程内的账目；`split_type` 与 `participants[].share` 从账目持久化的 `split_type` / `split_meta` 精准还原（老数据无 `split_meta` 时退回 `equal` / `1`），连同 `payer_id` 供编辑页无损回填。

**PUT `/api/expenses/:id`** — 部分更新（同上字段），校验归属；金额同样必须 > 0。
金额变化时**联动重算分摊**：显式传 `split_type`+`participants` 时按新方式重算（`none` 清空旧分摊），
只改金额则用原分摊人按 equal 重算——避免结算页明细与账目金额对不上。
**DELETE `/api/expenses/:id`** → `{ "deleted": true }`，级联删除该账目的分摊明细。

**GET `/api/trips/:id/settlement`**

```json
{
  "details": [
    { "category": "交通", "amount": 860, "note": "往返高铁票",
      "user_id": 1, "share": 430, "nickname": "林川" }
  ],
  "summary": [ { "user_id": 1, "nickname": "林川", "total": 950 } ]
}
```

**GET `/api/trips/:id/settlement/plan`** — 结算方案（谁该转给谁）

在上面的「分摊汇总」之外，结合每笔账的付款人 `payer_id` 计算净额（实付 − 应分摊），
再用贪心法给出最少转账笔数。未分摊完的余额默认归付款人，保证账目总额守恒。

```json
{
  "total_amount": 1945,
  "summary": [
    { "user_id": 1, "nickname": "林川", "paid": 1945, "share": 995, "net": 950 }
  ],
  "transfers": [
    { "from": 2, "from_nickname": "旅伴", "to": 1, "to_nickname": "林川", "amount": 950 }
  ],
  "payments": [
    { "id": 1, "from_user_id": 2, "from_nickname": "旅伴", "to_user_id": 1, "to_nickname": "林川", "amount": 500, "note": "先还一半", "created_at": "..." }
  ],
  "transfer_count": 1,
  "settled": false
}
```

- `net` 正数为应收、负数为应付；`settled=true` 表示已账平、无需转账。
- `payments` 来自 `settlement_payments`：只冲抵成员 `net` 与待转方案，**不计入 `total_amount` 与消费预算**。
- 算法实现在 `server/settlement-calc.js`（纯函数、零依赖，含分摊方式、还款冲抵与单元测试）。

**POST `/api/trips/:id/settlement/pay`** — 登记一笔还款，请求体 `{ "from_user_id": 2, "to_user_id": 1, "amount": 500, "note": "先还一半" }`；要求双方为本行程内不同成员、金额 > 0，返回最新 `settlement/plan`。
**DELETE `/api/trips/:id/settlement/payments/:pid`** — 撤销该行程下指定还款记录（不存在回 404），返回最新 `settlement/plan`。

**POST `/api/expenses/:id/splits/auto`** 按方式重分摊（先清空旧分摊再写入，事务）

请求体：`{ "split_type": "equal", "participants": [{ "user_id": 1 }, { "user_id": 2 }] }`

- `split_type` 支持 `equal` / `by_head` / `by_share` / `by_custom`；
- `by_share` 需带 `share` 权重，`by_custom` 需带每人 `amount` 且合计等于总额；
- 参与人必须属于本行程（含行程主人本人），否则 400；返回最新结算方案（与 `/settlement/plan` 同结构）。

**POST `/api/expenses/:id/splits`** 请求体：`{ "user_id": 2, "amount": 430 }`
- `user_id` 必须是正整数；`amount` 必须 > 0。
- `trip_id` 由账目反查，不接受客户端传入。
- 响应为更新后的完整 `settlement`。

前端方法：`api.finance.addExpense` / `updateExpense` / `removeExpense` / `budget` / `expenses` / `settlement` / `settlementPlan` / `paySettlement` / `removeSettlementPayment` / `addSplit` / `autoSplit`。

---

### 4.7 出行清单

| 接口 | 说明 |
|---|---|
| `GET /api/trips/:id/checklist` | 按 `sort_order` 升序 |
| `POST /api/trips/:id/checklist` | 请求体 `{ "text": "充电宝" }`，去空格后非空、≤200 字；自动排到末尾 |
| `POST /api/trips/:id/checklist/template` | 一键套用 24 项通用模板；已存在的同名项自动跳过，可重复调用；事务写入 |
| `PUT /api/checklist/:id` | 请求体 `{ "done": 1 }`；**不传 done 时自动取反**；返回更新后的行 |
| `DELETE /api/checklist/:id` | `{ "deleted": true }` |

改删都校验归属。错误：`缺少清单内容`。

模板接口返回：

```json
{ "added": 24, "skipped": 0, "total": 24 }
```

再次调用时 `added` 为 0、`skipped` 为 24，不会产生重复项。模板内容：证件 4 项、电子 4 项、衣物 4 项、洗漱 4 项、药品 4 项、杂项 4 项。

---

### 4.8 备忘录

| 接口 | 说明 |
|---|---|
| `GET /api/notes` | 本人全部备忘录，按 `updated_at` 倒序 |
| `POST /api/notes` | `{ "title": "行前提醒", "body": "...", "trip_id": 1, "day": 1 }`；`title` 必填，`day` 最小为 1 |
| `PUT /api/notes/:id` | 部分更新，`updated_at` 自动刷新 |
| `DELETE /api/notes/:id` | `{ "deleted": true }` |

`day` 落库，跨设备可见。错误：`缺少 title`、`备忘录不存在`。

---

### 4.9 AI 助手（真实大模型 + 自动降级）

**POST `/api/assistant/chat`** 请求体：

```json
{ "question": "预算还剩多少", "trip_id": 1 }
```
`question` 必填（去空格后非空）；`trip_id` 选填。

响应：
```json
{ "code": 0, "data": { "answer": "本次行程预算 3200 元，已记账 1945 元，剩余 1255 元。", "source": "rule" }, "message": "ok" }
```

| `source` | 含义 |
|---|---|
| `llm` | 真实大模型返回 |
| `rule` | 未配置 `LLM_API_KEY`，或调用失败/超时后自动降级 |

**上下文**：后端会把当前行程的**真实数据**拼进 prompt——行程标题/城市/日期/交通、总预算、已花与剩余、分类支出、每日时间轴（含时间、名称、天气）、最近 5 笔账目。所以回答基于本账号本行程的真实数字，不是写死文案。规则降级回复同样从库里读真实预算与目的地。

**降级保证**：没配 key 直接走规则回复；配了但大模型报错或超过 `LLM_TIMEOUT`（默认 12 秒）时，服务端记录错误日志并自动回退，**用户侧无感、演示不会白屏**。用户提问与助手回答都会写入 `assistant_messages` 表。

**GET `/api/assistant/messages`** → `[{ role: 'user'|'assistant', content, created_at }]`，按 id 升序；可选 query `trip_id` 按行程过滤（同时保留 `trip_id IS NULL` 通用记录）。
**DELETE `/api/assistant/messages`** → `{ "deleted": 2 }`；可选 query `trip_id` 只清空指定行程对话，不传则清空本人全部历史。

**配置示例**（兼容 OpenAI / DeepSeek / 通义 / 智谱 / 本地 Ollama）：
```bash
export LLM_API_KEY=你的key
export LLM_BASE_URL=https://api.deepseek.com/v1
export LLM_MODEL=deepseek-chat
node server.js
```
启动日志出现「助手: 已配置大模型」即生效。key 只在服务端环境变量，不下发小程序、不写日志、不入库。

---

### 4.10 AI 排行程（草稿预览 + 导入）

借鉴开源项目 travel-road-sage 的「生成攻略」流程，把大模型输出约束成结构化 JSON，**先预览、后落库**，模型出错也不会污染已有行程。

**POST `/api/trips/:id/ai-plan`**

请求体：`{ "preferences": "带爸妈，少走路，喜欢美食" }`（≤200 字，可空）

响应：
```json
{
  "title": "贵阳 · 轻松排程",
  "source": "llm",
  "days": [
    { "date": "2026-07-24", "items": [
      { "time": "09:00", "name": "青岩古镇", "category": "景点", "note": "上午人少", "duration": "2h" }
    ] }
  ]
}
```

- 日期只取当前行程 `start_date ~ end_date`，最多 10 天；每天最多 6 个安排。
- `source` 为 `llm`（大模型生成）或 `rule`（本地模板兜底）。
- **不写数据库**，纯预览；未配置 `LLM_API_KEY` 或模型返回非法 JSON 时自动走本地模板，接口照常可用。

**POST `/api/trips/:id/ai-plan/apply`**

请求体：`{ "days": [ ... ] }`（即上一步的 `days` 原样回传）

响应：`{ "created": 12 }`

- 只接受落在本次行程日期内的 day，超出范围的直接跳过；每条 name 非空才写入。
- 导入时对缺少坐标的条目自动并发调用高德地理编码补全 `lat`/`lng`（1.5 秒总预算内完成），使路线图即导即可画线。
- 事务写入，失败整体回滚；重复导入会追加，不会覆盖已有安排。

---

### 4.11 高德地图代理（key 只在后端）

> 高德属于中国合规地图服务商白名单。前端只调自己的后端，不接触 key，也不需要在小程序后台配置 `restapi.amap.com` 合法域名。
> 坐标统一 **GCJ-02** 火星坐标，顺序 **经度在前、纬度在后**，与微信 `<map>` 组件一致，无需转换。
> 服务端带 **5 分钟内存缓存** 与 **8 秒超时**，避免浪费个人开发者额度。

| 接口 | 前端方法 | 参数 | 返回 |
|---|---|---|---|
| `GET /api/amap/config` | `api.amap.config()` | 无 | `{ configured: true/false, provider: 'amap' }` |
| `GET /api/amap/search` | `api.amap.search(keyword, city, page)` | `keyword` 必填；`city`、`page`、`pageSize` 选填 | `{ list: [{id,name,address,city,adcode,category,location:{lng,lat},tel,cost}], count }` |
| `GET /api/amap/detail` | `api.amap.detail(id)` | `id` 必填 | 同上单个对象，额外 `photos[]` |
| `GET /api/amap/geocode` | `api.amap.geocode(address, city)` | `address` 必填 | `{ location:{lng,lat}, formatted_address, level }` |
| `GET /api/amap/regeo` | `api.amap.regeo(lng, lat)` | `location` 格式 `经度,纬度` | `{ formatted_address, addressComponent }` |
| `GET /api/amap/direction` | `api.amap.direction(origin, destination, mode)` | `origin`/`destination` 为 `经度,纬度`；`mode` = `driving`/`walking`/`riding` | `{ mode, paths: [{distance,duration,traffic_light,steps:[{instruction,distance,duration,path}]}] }` |
| `GET /api/amap/weather` | `api.amap.weather(city)` | `city` 必填（城市名，如「贵阳」；服务端自行换 adcode） | `{ city, adcode, updated, casts: [{ date, week, dayWeather, nightWeather, dayTemp, nightTemp, wind }] }` |
| `GET /api/amap/distance` | `api.amap.distance(origins, destination, mode)` | `origins` 多个起点用 `\|` 分隔，`destination` 是**单个**终点；`mode` = `driving`/`walking` | `{ mode, results: [{distance,duration}] }` |

配置 key：在 <https://console.amap.com> 创建应用并添加 Key，**服务平台必须选「Web服务」**，然后设置 `AMAP_KEY` 环境变量重启后端。**严禁**把真实 key 写进代码或提交仓库；`server/amap.js` 里只保留占位符。

未配置 key 时：`/api/amap/config` 永远可用并返回 `configured: false`；其余地图接口返回 **503** 且 message 含「高德 API key 未配置」，页面据此走本地兜底（路线页用本地估算、地点库用 `/api/spots` 种子数据），**不能白屏或弹错误框**。

---

### 4.12 只读分享（免登录）

给行程生成分享码，好友点开转发卡片就能看行程，**不需要登录、也没有任何写权限**。

**POST `/api/trips/:id/share`** — 开启分享。已有码直接复用（已经发出去的卡片不会因为再点一次就失效）：

```json
{ "code": 0, "data": { "share_code": "r4q288xw", "reused": false } }
```

分享码 8 位，字母表 `23456789abcdefghjkmnpqrstuvwxyz`（去掉 0/1/o/i/l，手抄和口头转述都不会错），约 1.6×10⁷ 种组合，由 `crypto.randomInt` 生成，撞码时按唯一索引重试。

**DELETE `/api/trips/:id/share`** → `{ "shared": false }`，关闭后旧链接立即 404。非本人行程 → 404，未登录 → 401。

**GET `/api/share/:code`** — **免登录**（`needAuth: false`），返回脱敏快照：

```json
{
  "title": "贵阳 · 山城慢游",
  "city": "贵阳",
  "start_date": "2026-07-24",
  "end_date": "2026-07-27",
  "transport": "高铁",
  "cover": "",
  "owner": "林川",
  "day_count": 3,
  "item_count": 4,
  "days": [
    {
      "date": "2026-07-24",
      "weather": "多云",
      "temp": "22~28℃",
      "route": "青岩古镇 → 甲秀楼",
      "items": [
        { "time": "09:00", "name": "青岩古镇", "category": "景点", "note": "西门进，先逛背街", "duration": "2.5h" }
      ]
    }
  ]
}
```

**脱敏规则**：这是唯一对外开放的业务读接口，按**白名单**挑字段，而不是把整行丢出去。

| 不返回 | 原因 |
|---|---|
| `trips.id` / `user_id` | 防猜 id、防定位到具体账号 |
| `budget` / 账目 / 分摊明细 | 金额是隐私 |
| 备忘录 / 出行清单 | 私人内容 |
| 条目 `id` / `lat` / `lng` | 前端渲染用不着，少一个字段少一分被爬的风险 |

分享码格式非法（比如含 `0`）与「已关闭」返回同一句 `分享不存在或已关闭`（404），不区分——避免被用来探测哪些码曾经存在。

前端：行程详情「分享这份计划」→ 生成码 → 提示点右上角「···」转发（`onShareAppMessage` 的 `path` 带 `code`）；好友打开 `pages/share/share?code=xxx`，页面只读、无任何写操作。前端方法：`api.trips.share(tripId)` / `api.trips.revokeShare(tripId)` / `api.share.get(code)`。

### 4.13 分享海报与二维码点阵（免登录）

**GET `/api/share/:code/qr`** — **免登录**，返回二维码的 0/1 点阵，供海报在 canvas 上逐格绘制：

```json
{
  "code": "r4q288xw",
  "text": "https://voyage.example.com/s/r4q288xw",
  "clickable": true,
  "version": 4,
  "size": 33,
  "rows": ["111111100101010111111110001010101", "..."]
}
```

| 字段 | 说明 |
|---|---|
| `text` | 二维码实际编码的内容 |
| `clickable` | `text` 是否为可点开的网址；`false` 表示内容只是分享码文本 |
| `version` / `size` | QR 版本与边长（模块数），`size = version × 4 + 17` |
| `rows` | 行优先，每行 `size` 个字符，`'1'` 为深色模块 |

**为什么返回点阵而不是 PNG**：海报整张在本地 canvas 合成，点阵可以直接 `fillRect`，不必用 `wx.getImageInfo` 拉网络图片。真机上「域名白名单 / 临时文件路径 / iOS 图片缓存」这三步都容易翻车，少一次网络图片就少三个坑。

**二维码内容由 `SHARE_BASE_URL` 决定**：

- 配了（例如 `https://voyage.example.com`）→ 内容为 `https://voyage.example.com/s/<分享码>`，扫码可直达只读页；
- 没配 → 内容只有 8 位分享码，海报上同时印大号分享码，文案自动改成「打开 Voyage 输入分享码」。

二维码编码是后端 `server/qrcode.js` 自己实现的（字节模式、纠错级别 M、版本 1~10 自适应），不引任何依赖。正确性不是「看着像」就算：把矩阵渲染成像素后交给 `jsQR` 解码，8 组文本 × 8 种掩码共 64 例全部还原原文，另有一次「从成品海报图里裁出二维码区域再扫」的端到端验证。

### 4.14 快速规划（免建行程，城市 + 天数直接出路线）

对标小红书式攻略：用户只给「目的地 + 待几天」，直接拿到按天分好的时间轴（真实地点、推荐理由、建议时长），确认后一键保存为新行程。**不需要先建行程**，与 4.10 的行程模式互补。

**POST `/api/planner/quick`**

请求体：`{ "city": "成都", "days": 3, "start_date": "2026-08-01", "preferences": "美食优先" }`

| 字段 | 必填 | 说明 |
|---|---|---|
| `city` | 是 | 目的地，带「市」后缀也能命中（内部去后缀归一化），≤50 字 |
| `days` | 否 | 天数 1~10，缺省 3；越界收敛到边界 |
| `start_date` | 否 | 出发日期，缺省为明天 |
| `preferences` | 否 | 偏好，≤200 字 |

响应：`{ "title": "成都 · 经典路线", "source": "guide", "days": [{ "date": "...", "area": "老城休闲线", "items": [{ "time": "09:00", "name": "宽窄巷子", "category": "景点", "note": "早去人少，掏耳朵体验可试", "duration": "2h" }] }] }`

结构与 4.10 的草稿一致（可直接走 `/ai-plan/apply` 落库），多一个 `area` 字段标注当天走的片区线，前端展示为标签。

**生成链路三档**：

1. 配了 `LLM_API_KEY` → 大模型生成，内置攻略库地点作为候选喂给模型压幻觉（`source: "llm"`）；
2. 没配 key 但城市在内置攻略库 → 直接按天数取片区拼路线（`source: "guide"`）；
3. 都不行 → 通用占位模板（`source: "rule"`），与行程模式降级一致，保证任何城市都有响应。

**内置攻略库**（`server/city-guides.js`，零依赖、离线可用）：北京、上海、成都、重庆、西安、杭州、长沙、广州、厦门、昆明 10 城，每城 3 条片区线（如成都「老城休闲线 / 熊猫市井线 / 都江堰山水线」），每线 4~5 个条目，内容约定（时间升序、分类白名单、每天必有餐饮或交通）由 `city-guides.test.js` 结构校验锁死。超过 3 天的行程循环复用片区，`area` 加「深度游」标记。

**GET `/api/planner/cities`** — 返回 `{ "cities": ["北京", "上海", ...] }`，前端做快捷选择 chips。

**前端**：`pages/ai-plan` 双模式——带 `tripId` 进入行程模式（生成后「导入到行程」）；不带参数进入快速模式（「保存为新行程」：按出发日期 + 天数建行程 → 复用 apply 写入时间轴 → 跳转行程详情）。入口两处：行程列表页「AI 帮我排行程」（快速模式）、行程详情页「AI 排行程」行（行程模式）。前端方法：`api.planner.quick(data)` / `api.planner.cities()`。

---

**前端**：`pages/share-poster/share-poster`，入口两处——行程详情分享行的「海报」按钮、只读分享页的「生成分享海报」（访客也能存，数据全走免登录接口）。海报按 750×1180 设计稿绘制、导出 1500×2360 PNG；保存用 `wx.saveImageToPhotosAlbum`，用户拒绝授权时引导去 `wx.openSetting` 打开。

---

### 小红书图文解析

`POST /api/planner/parse` 使用登录令牌，提交 `text` 和 `start_date`。同一入口接受攻略文字、分享口令或公开笔记链接。客户端无需传入图片地址。响应为行程草稿，用户确认后才调用保存或导入接口。

链接解析返回 `link_info`。其中 `image_count` 为公开页面能提取的去重配图数，`pages` 是识别成功的配图，`warning` 说明未读图片或需人工核对的顺序。每项包含从 1 开始的图号 `index`、模式 `engine`（`vision` 或 `ocr`）、文字 `text`、方向待核对标记 `uncertain` 和 `routes`。路线由天数 `day`（图上未标注时为 `null`）和有序地名 `stops` 组成。地名顺序用于生成草稿，实际路网由路线页另行查询。

后端仅从公开笔记状态或分享元数据读取配图，按顺序尝试前 18 张 JPEG、PNG 或 WebP，单张不超过 4 MiB，单次保留不超过 24 MiB。图片只在内存中处理。视觉模式通过 [Chat Completions 多图接口](https://help.aliyun.com/zh/model-studio/vision) 分批提交图片内容。Windows 开发环境可回退到本地 OCR。模型只看到各自需要的内容，图片地址和凭据不会传给文本模型。

无法读取图片时仍可用有效正文提取。遇到登录验证、图片不可用且没有有效攻略文字、或无法识别地点时，接口会提示补充文字。不会绕过登录或验证。草稿沿用最多 10 天、每天 8 个地点的限制。

## 5. 数据模型（14 张表）

| 表 | 关键字段 | 用途 |
|---|---|---|
| `users` | id, openid, nickname, avatar, created_at | 用户（微信 openid 登录 / 行程旅伴） |
| `trips` | id, user_id, title, city, start_date, end_date, transport, cover, budget, status, lat, lng, **share_code** | 行程；`share_code` 非空表示开启了只读分享 |
| `trip_days` | id, trip_id, day_index, date, weather, temp, route | 每日安排，`UNIQUE(trip_id, day_index)` |
| `day_items` | id, day_id, time, name, category, note, duration, lat, lng, sort_order | 时间轴条目 |
| `spots` | id, name, city, category, address, hours, ticket, cover, rating | 地点库 |
| `favorites` | id, user_id, spot_id, city, note, created_at | 收藏 |
| `expenses` | id, trip_id, category, amount, note, spent_on, payer_id, **split_type**, **split_meta** | 账目（持久化分摊模式与权重元数据） |
| `trip_members` | id, trip_id, user_id, created_at | 行程旅伴关联，`UNIQUE(trip_id, user_id)` |
| `settlement_payments` | id, trip_id, from_user_id, to_user_id, amount, note, created_at | 结算已还款记录（冲抵净额，不计入消费） |
| `expense_splits` | id, expense_id, user_id, amount | 分摊明细 |
| `checklists` | id, trip_id, text, done, sort_order | 出行清单 |
| `notes` | id, user_id, trip_id, title, body, day, updated_at | 备忘录 |
| `assistant_messages` | id, user_id, trip_id, role, content, created_at | 助手对话 |
| `stays` | id, trip_id（唯一）, name, address, phone, note, lat, lng | 住宿 |

表间通过 `user_id` / `trip_id` / `day_id` / `expense_id` 关联并级联删除（`ON DELETE CASCADE`，启动时执行 `PRAGMA foreign_keys = ON`）。建了 8 个索引（`idx_trips_user`、`idx_days_trip`、`idx_items_day`、`idx_expenses_trip`、`idx_fav_user`、`idx_members_trip`、`idx_payments_trip`、`idx_trips_share`）。其中 `idx_trips_share` 是**部分唯一索引**（`WHERE share_code IS NOT NULL`）——SQLite 的 `ALTER TABLE` 加不了 `UNIQUE`，老库靠这个索引保证分享码不重复。旧库兼容通过 `migrate()` 显式补列（`trips.lat/lng`、`trips.share_code`、`notes.day`、`expenses.split_type/split_meta`），不丢数据。

## 6. 种子数据（联调时实际看到的内容）

首次启动自动建表并写入，队友看到一致：

- **用户**：林川（id=1，当前登录）、旅伴（id=2，分摊用）
- **行程**：贵阳 · 山城慢游，2026-07-24 ~ 07-27，预算 3200 元
- **每日安排**：3 天；第 1 天 4 项时间轴（青岩古镇 → 古镇卤猪脚 → 甲秀楼 → 二七路小吃街），带经纬度
- **账目**：4 笔共 1945 元（交通 860 / 住宿 720 / 餐饮 320 / 门票 45），前 3 笔在两人间平摊
- **清单** 4 项、**备忘录** 2 条、**收藏** 2 个、**地点库** 4 个、**住宿** 1 条（甲秀楼附近酒店）

重置：`cd server && node db.js --reset`。数据库文件 `server/data/voyage.db` 不入库。

---

## 7. 容错与降级约定

- **后端未启动**：所有读操作「接口优先、失败回落本地」，页面显示兜底数据 + 友好提示，不白屏。
- **大模型不可用**：助手自动降级规则回复（`source: rule`）。
- **高德未配置/超时**：路线页用本地估算、地点库用种子数据。
- **token 过期**：`api.js` 清本地态并提示重新登录，`app.js` 已处理静默重登。

---

## 8. 排错

| 现象 | 原因 / 处理 |
|---|---|
| 启动报「JWT_SECRET 必须…」 | `NODE_ENV=production` 未配安全密钥，按 1.3 配置 ≥32 位随机串 |
| 启动报「CORS_ORIGINS 禁止 *」 | 生产环境必须显式列出允许来源 |
| 启动报 `node:sqlite` 报错 | Node < 22.5，升级 Node |
| 启动报 `EADDRINUSE` | 端口被占用，换 `PORT=3001` 或杀掉旧进程 |
| 高德报「key 未配置」 | 没设 `AMAP_KEY`，按 4.10 配置后重启 |
| 高德报「请求超时」 | 本机到 `restapi.amap.com` 不通，页面走兜底即可 |
| `url not in domain list` | 开发者工具没勾「不校验合法域名」 |
| 401 登录已过期 | 重新 `wx.login`，`app.js` 已自动处理 |
| 连不上 localhost:3000 | 后端没启动，或手机把 localhost 指向了自己（改用电脑局域网 IP） |
| 助手 `source: rule` | 未配 `LLM_API_KEY` 或调用失败降级，功能不受影响 |
| 数据改乱了 | `node db.js --reset` 恢复种子 |

---

## 9. 真机与体验版上线准备

1. **后端部署**：把 `server/` 部署到具备公网 HTTPS 域名的服务器（Node ≥ 22.5）。
2. **环境变量**：必配 `NODE_ENV=production`、`JWT_SECRET`（≥32 位）、`CORS_ORIGINS=https://你的域名`（禁止 `*`）；选配 `WX_APPID`/`WX_APPSECRET`、`AMAP_KEY`、`LLM_*`。`config.js` 会在启动时校验，不满足直接拒绝启动。
3. **小程序后台**：<https://mp.weixin.qq.com> →「开发管理 → 开发设置 → 服务器域名」，把后端 HTTPS 域名加入 `request 合法域名`（高德由后端代理，**不需要**配 `restapi.amap.com`）。
4. **前端切换**：`utils/api.js` 把 `USE_LOCAL` 改 `false`、`BASE_URL` 改成线上 HTTPS 域名。
5. **验收**：关闭「不校验合法域名」，真机预览确认登录、行程、住宿、地图、记账、助手均正常，再上传体验版。

> 当前阶段按团队约定**不做公网部署**，真机走查使用同 WLAN 局域网地址（`utils/dev-host.local.js`，不入库）+ 勾选「不校验合法域名」。

---

## 10. 新增接口流程

1. 群里提需求 → zxj 在 `server/routes.js` 加路由与 handler（含输入校验 + 归属校验）。
2. zxj 在 `utils/api.js` 加封装方法（该文件其他人只读不改）。
3. zxj 补 `server/smoke-test.js` 用例、更新本文档，跑通 124 项冒烟后通知使用方。

---

## 11. 测试清单

全部零依赖，Node ≥ 22.5 直接跑：

| 命令 | 覆盖 | 当前结果 |
|---|---|---|
| `node server/run-smoke.js` | 全部 HTTP 接口、鉴权、分享、二维码、熔断 | 124 通过 |
| `node server/chain-test.js` | **全链路**：模拟 wx 环境加载真实 `utils/api.js` → 后端 → 高德 → 页面 model 格式化（需后端已启动在 3000 且配 `AMAP_KEY`） | 18 通过 |
| `node server/llm-test.js` | 大模型问答真实/降级两条分支（本地假服务） | 17 通过 |
| `node server/settlement-calc.test.js` | 结算算法 8 项 | 8 通过 |
| `node server/ledger.test.js` | 账本 5 项 | 5 通过 |
| `node server/date-utils.test.js` | 日期工具 11 项 | 11 通过 |
| `node server/route-order.test.js` | 路线优化 30 项 | 30 通过 |
| `node server/qrcode.test.js` | 二维码 17 项 | 17 通过 |
| `node server/city-guides.test.js` | 城市攻略库 22 项 | 22 通过 |

> `chain-test.js` 是唯一覆盖「前端封装 → 后端 → 第三方 API → 页面数据层」的测试。它曾发现两个冒烟测试查不到的真实缺陷：高德路线缺少 `extensions=all`、折线字段名为 `polyline` 而非 `path`（导致地图无线路），两条均已修复并加入断言。
