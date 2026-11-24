# Voyagr 旅行规划小程序 · 高德地图接入 TRD（专项）

> TRD = Team & Technical Requirement Document（分工与技术协作约定）
> 编写日期：2026-11-24　｜　编写人：zxj（郑小君）
> 定位：**地图能力专项补充文档**。文件所有权、Git 分支、提交规范的最终权威仍是 [`docs/分工TRD.md`](./分工TRD.md)；本文档只定义高德地图接入的技术契约、谁消费哪些接口、怎么验收。
> 适用阶段：五人「前后端联调」阶段并行追加，不改变原有页面分工。

---

## 代号对照表（与原 TRD 完全一致）

| 代号 | 角色 | 在地图专项中的职责 |
|---|---|---|
| **yzh** | 首页模块负责人 | 新建行程页用地理编码把目的地名称转成经纬度 |
| **ljy** | 行程主线负责人 | 路线页用真实驾车/步行路线替换「按驾车估算步行」 |
| **py** | 行程财务与助手负责人 | （可选）助手回答路线类问题时引用真实耗时 |
| **csh** | 收藏与我的负责人 | 收藏/地点详情页用 POI 搜索与详情，替代硬编码示例地点 |
| **zxj** | 技术负责人（郑小君） | 高德代理后端、公共接口封装、key 配置、文档与合并 |

> 文档中所有 Owner、分支名、页面注释统一使用上述代号。

---

## 0. 背景与目标（自包含，不依赖其他文档）

### 0.1 为什么要接

设计稿 s07「路线与地图」和 s13「地点详情」需要真实地图数据，当前实现存在三处缺口：

| 位置 | 当前状态 | 具体表现 |
|---|---|---|
| `pages/route/route.wxml` 第 16–27 行 | 静态示意图 | 用一张 `map_route.jpg` 当地图，两个点位是写死的覆盖层，不是真实地图 |
| `pages/route/model.js` 第 27–35 行 | 步行耗时靠估算 | `estimateWalkDuration()` 把驾车分钟数 × 2.1，`estimateWalkDistance()` 把驾车公里数 × 0.34，并非真实步行数据 |
| `pages/favorites/model.js` | 地点数据是硬编码 | 示例地点「甲秀楼」和行程 ID `demo-guiyang` 写死在前端，没有搜索能力 |

后端种子数据里已有 4 个贵阳时间轴项带 `lat/lng`（例如甲秀楼 `106.7042,26.5729`），只是没有地图服务来消费它们。

### 0.2 接入目标

1. 五人统一通过**我们自己的后端** `/api/amap/*` 使用高德能力，任何页面都不直连高德。
2. key 只存在于后端环境变量，**不出现在小程序代码、仓库、文档或聊天记录里**。
3. key 没配好时，所有页面自动走本地兜底，功能不可用但**不白屏、不弹错误框**。
4. ljy 能拿到真实驾车/步行耗时，csh 能搜索真实 POI，yzh 能把地址转成坐标。

### 0.3 明确不做

- 不引入高德小程序 SDK 或 JS API：本方案只走 Web 服务 REST 代理。
- 不引入非白名单图源：Google Maps、Apple Maps、国际版 Bing、Mapbox、Leaflet + 境外 OSM 瓦片一律禁止。
- 不在前端做任何 key 配置、域名白名单配置或高德请求。
- 不做自研地图渲染、不做离线地图包。

---

## 1. 合规红线（所有人必读）

1. **服务商白名单**：中国境内地图服务只允许腾讯地图、高德地图、百度地图、天地图。本项目已选用**高德地图**，属于白名单内，可以正常使用。
2. **绝不写入真实 key**：代码、文档、提交记录、聊天、截图里都不允许出现真实可用的 key。`travel-server/amap.js` 里保留的只能是占位符：
   `Please apply for your own key at the 高德开放平台 and replace this placeholder`
3. **key 只在服务端**：通过环境变量 `AMAP_KEY` 注入后端进程，由代理层在转发时附加。前端小程序没有任何 key，也不需要把 `restapi.amap.com` 配置到小程序合法域名里。
4. **申请入口**：高德开放平台控制台 `https://console.amap.com`，个人账号实名认证 → 创建应用 → 添加 Key → **服务平台必须选「Web服务」**。选错成「微信小程序」或「Web端 JS API」会导致本方案全部接口报权限错误。
5. **额度约束**：个人开发者 key 有 QPS 和日调用量限制。代理层已做 5 分钟内存缓存，**任何页面禁止在 `onShow` 里轮询地图接口**。
6. **坐标合规**：统一使用 GCJ-02（火星坐标），格式是 `经度,纬度`，例如甲秀楼 `106.7042,26.5729`。高德与微信 `<map>` 组件坐标系一致，不需要换算。不标注军事禁区、涉密单位或未公开敏感坐标。

---

## 2. 架构与数据流

```
小程序页面（yzh / ljy / csh / py 各自目录）
   │  api.amap.search(...) / api.amap.direction(...)
   ▼
utils/api.js 的 amap 模块（zxj 独占）
   │  自动注入 token，统一走 request()，HOST 仍是 localhost:3000
   ▼
我们自己的后端 travel-server/  →  /api/amap/*（7 个路由，需登录）
   │  注入 AMAP_KEY + 5 分钟内存缓存 + 8 秒超时 + 错误归一化
   ▼
高德 Web 服务  https://restapi.amap.com/v3/*
   │  JSON 响应
   ▼
原路返回统一格式  { code: 0, data: {...}, message: "ok" }
```

**为什么加一层后端**：key 如果写在小程序前端 JS 里，会被抓包直接拿走，别人可以盗用你的额度；后端代理后，前端只知道 `/api/amap/*`，既隐藏 key，又方便统一加缓存、限流和降级。

---

## 3. 文件所有权矩阵（地图专项）

> 标记「已完成」的文件由 zxj 写好并放在相应位置，队友**只读、不修改**。

| 文件 / 目录 | 唯一 Owner | 状态 | 其他成员 |
|---|---|---|---|
| `travel-server/amap.js`（仓库外） | zxj | 已完成 | 不参与，后端不在 Git 仓库里 |
| `travel-server/routes.js`（仓库外） | zxj | 已完成（7 路由） | 不参与 |
| `travel-server/server.js`（仓库外） | zxj | 已完成（启动日志） | 不参与 |
| `travel-server/smoke-test.js`（仓库外） | zxj | 已完成（用例 [12]） | 不参与 |
| `utils/api.js` 的 `amap` 模块 | zxj | 已完成 | 只读，禁止自行加接口方法 |
| `docs/api.md` 第 5 节 | zxj | 已完成 | 只读 |
| `docs/高德地图接入TRD.md` | zxj | 本文档 | 只读 |
| `pages/route/**` | ljy | 待改造 | 只读 |
| `pages/trip-detail/**` | ljy | 时间轴经纬度待喂地图 | 只读 |
| `pages/favorites/**`、`pages/spot-detail/**` | csh | 待改造 | 只读 |
| `pages/trip-edit/**` | yzh | 待改造 | 只读 |
| `pages/assistant/**` | py | 可选改造 | 只读 |
| 其余页面 | 原 owner 不变 | 地图专项不涉及 | — |

**硬性边界**：队友不改后端、不改 `utils/api.js`、不申请 key、不写 key、不改 `app.*` / `custom-tab-bar/` / `docs/**`。需要新地图接口，按第 7 节流程报给 zxj。

---

## 4. 接口契约（7 个，后端已实现）

所有接口都需要登录（token 由 `utils/api.js` 自动注入）；统一返回 `{ code: 0, data: {...}, message: "ok" }`，失败时 `api.js` 会 reject 一个带 `message` 的 Error。

| 前端调用 | 后端路由 | 高德原始接口 | 入参 | 返回 `data` | 主要消费方 |
|---|---|---|---|---|---|
| `api.amap.config()` | `GET /api/amap/config` | 无（本地判断） | 无 | `{configured: true/false, provider: 'amap'}` | 全体：先判断再决定是否启用 |
| `api.amap.search(keyword, city, page)` | `GET /api/amap/search` | `/v3/place/text` | `keyword` 必填；`city` 选填；`page` 默认 1；`pageSize` 默认 20 | `{list:[{id,name,address,city,adcode,category,location,tel,cost}], count}` | csh |
| `api.amap.detail(id)` | `GET /api/amap/detail` | `/v3/place/detail` | `id` 必填 | 单个 POI 对象，额外含 `photos[]` | csh |
| `api.amap.geocode(address, city)` | `GET /api/amap/geocode` | `/v3/geocode/geo` | `address` 必填；`city` 选填 | `{location:{lng,lat}, formatted_address, level}` | yzh、ljy |
| `api.amap.regeo(lng, lat)` | `GET /api/amap/regeo` | `/v3/geocode/regeo` | `location` = `经度,纬度` | `{formatted_address, addressComponent}` | ljy、csh |
| `api.amap.direction(origin, destination, mode)` | `GET /api/amap/direction` | `/v3/direction/{mode}` | 起终点格式 `经度,纬度`；`mode` 只能是 `driving` / `walking` / `riding` | `{mode, paths:[{distance, duration, traffic_light, steps:[{instruction,distance,duration,path}]}]}` | ljy |
| `api.amap.distance(origins, destinations, mode)` | `GET /api/amap/distance` | `/v3/distance` | 多个点用 `\|` 分隔；`mode` 支持 `driving` / `walking` | `{mode, results:[{distance, duration}]}` | ljy |

**补充约定**

- 坐标字段顺序是 `经度,纬度`；返回对象里是 `{lng: 106.7042, lat: 26.5729}`，顺序相反，别弄混。
- `distance` 和 `duration` 已被后端转成数字（米 / 秒），页面直接格式化，不需要 `parseFloat`。
- 高德返回 `status != 1` 时，后端抛高德的 `info` 文案；页面 catch 后走兜底，**不要把这个技术文案直接弹给用户**。
- 代理层已经做了 5 分钟内存缓存（最多 200 条）和 8 秒超时，页面侧不需要再做缓存。

---

## 5. 分阶段任务与验收标准

> 阶段 0 由 zxj 完成；阶段 1–3 是五人联调期间并行追加的工作，各改各的目录，互不依赖。阶段 4 为可选项。

### 阶段 0：zxj 完成代理基建（已完成）

**交付内容**

- `travel-server/amap.js`：代理核心，key 占位符、超时、缓存、字段归一化。
- `travel-server/routes.js`：注册 7 个 `/api/amap/*` 路由。
- `travel-server/server.js`：启动日志显示高德配置状态，不打印 key。
- `utils/api.js`：新增 `amap` 模块（7 个方法），复用原有 `request()`。
- `docs/api.md` 第 5 节 + 本文档。
- `smoke-test.js` 新增 [12] 高德用例（未配置走降级 / 已配置拿真实 POI），冒烟测试 **24/24 通过**。

**阶段 0 收尾（2026-11-24 已完成）**

1. ✅ 到 `https://console.amap.com` 申请「Web服务」类型的 key（注意：不能选「微信小程序」或「Web端 JS API」，否则报 `USERKEY_PLAT_NOMATCH`）。
2. ✅ 在 `D:/miniprogramstudy/travel-server/` 设置环境变量后重启后端：
   - PowerShell：`$env:AMAP_KEY="你的key"; node server.js`
   - Git Bash：`AMAP_KEY=你的key node server.js`
3. ✅ 启动日志出现「高德代理: 已配置 AMAP_KEY」，`api.amap.config()` 返回 `configured: true`；地点搜索、路线规划、地理编码实测返回真实数据。

**注意**：key 只在 zxj 本机环境变量中，未写入任何文件或提交到仓库；队友本机后端若未带该环境变量会自动走本地兜底，页面不会白屏。

**踩坑记录**：高德「距离测量」`/v3/distance` 的参数是 `origins`（复数，多起点 `|` 分隔）+ **`destination`（单数，单个终点）**，`type` 用数字 `1`（驾车）/`3`（步行）；早期实现误用 `destinations` 和字符串 `mode`，导致 `MISSING_REQUIRED_PARAMS`，已修复并在后端兼容旧参数名。

### 阶段 1：ljy 路线页接真实路线

**可改文件**：`pages/route/route.js`、`pages/route/model.js`、`pages/route/route.wxml`（只这三个）。

**步骤**

1. `onLoad` 先调 `api.amap.config()`。`configured === false` 时保持现有 `DEFAULT_ROUTE` 和 `estimateWalkDuration/estimateWalkDistance()` 估算逻辑，页面底部保留「示意地图 · 离线估算」提示。
2. `configured === true` 时，起终点用 `api.amap.geocode(name, city)` 换成坐标，再调 `api.amap.direction(origin, destination, 'driving')` 拿真实驾车 `paths[0].duration/distance`；切步行时用 `mode: 'walking'`，**不要再乘 2.1 和 0.34**。
3. 需要步行/驾车多条路线对比时，用 `api.amap.distance(origins, destinations, mode)` 拿批量结果。
4. 所有地图调用都要 `try/catch`，失败回退到原估算值并显示「网络慢，已用估算」。

**验收标准**

- 配好 key 后，驾车和步行分别显示高德返回的真实耗时；步行耗时不再等于驾车 × 2.1。
- 未配置 key 或后端未启动时，路线页仍有数据、有提示、不白屏。
- 页面没有出现任何高德 key，也没有出现 `wx.request` 直连 `restapi.amap.com`。

### 阶段 2：csh 地点搜索与详情

**可改文件**：`pages/favorites/**`、`pages/spot-detail/**`。

**步骤**

1. 收藏页加搜索框，输入后调 `api.amap.search(keyword, city)`，列表展示 `name / address / city`。
2. 点列表项调 `api.amap.detail(id)` 填充详情页的地址、电话、分类、坐标字段。
3. `configured === false` 时隐藏或禁用搜索框，显示「地点搜索暂不可用」，继续用后端 `/api/spots` 的 4 个种子地点。
4. 高德 POI 加入行程时，把 `location.lng / location.lat` 写进 `api.trips.addItem(dayId, {...})` 的 `lat / lng` 字段。

**验收标准**

- 配好 key 后搜索「甲秀楼」能出高德结果，详情页显示真实地址和电话。
- 加入行程后 `GET /api/trips/:id/days` 能看到新时间轴项且带经纬度。
- 未配置 key 时收藏页和详情页仍可用，种子数据照常展示。

### 阶段 3：yzh 新建行程地址转坐标

**可改文件**：`pages/trip-edit/**`。

**步骤**

1. 目的地/城市输入完成后调 `api.amap.geocode(address, city)`，把返回的 `{lng, lat}` 暂存在页面 data 里。
2. 提交行程时把坐标随表单带上；后端 `trips` 表目前没有坐标字段，先在页面内使用或写入 `note`，需要加字段时按第 7 节报给 zxj。
3. `configured === false` 时跳过地理编码，行程保存流程完全不受影响。

**验收标准**

- 输入「贵阳市南明区甲秀楼」能得到约 `106.7xxx, 26.5xxx` 的坐标。
- 未配置 key 或地址查不到时，行程仍能正常保存，不阻塞用户。

### 阶段 4（可选）：py 助手路线问答增强

**可改文件**：`pages/assistant/**`。本阶段 py 的主线仍是财务接口联调，地图属于有余力再做的内容。

- 用户问「怎么走 / 路线」时，调 `api.amap.direction()` 生成真实耗时文案，替换后端 `assistantChat()` 里的固定规则回复。
- 未配置 key 时保持现有规则回复，不影响助手基本功能。

### 阶段 5：zxj 真机与上线

- 后端部署到公网 HTTPS 地址；小程序后台 `mp.weixin.qq.com` 配置的是**我们自己的 HTTPS 域名**，不是高德域名。
- 把 `utils/api.js` 的 `USE_LOCAL` 改为 `false`、`BASE_URL` 改为线上域名。
- 检查 key 的调用量，必要时在高德控制台设置配额告警；轮换 key 时只改环境变量，不动代码。

---

## 6. 降级与异常约定（全阶段强制）

| 场景 | 表现 | 页面必须怎么处理 |
|---|---|---|
| 未配置 key | `config()` 返回 `configured: false`，其他接口返回「高德 API key 未配置…」 | 隐藏地图入口或置灰，使用本地兜底数据，**不弹错误框** |
| 网络超时（超过 8 秒） | 后端抛「高德服务请求超时（8 秒）」 | catch 后回退估算值，轻提示「网络慢，已用估算」 |
| 高德返回业务错误 | 后端抛高德 `info` 文案 | catch 后回退，不把技术文案直接展示给用户 |
| QPS / 日调用量超限 | 高德返回额度相关 `info` | 依赖 5 分钟缓存；禁止 `onShow` 轮询，改为用户主动触发 |
| 地址查不到坐标 | `geocode` 抛「未找到该地址」 | 保持原输入，允许继续保存，不阻塞流程 |
| 坐标字段为 `null` | 返回对象的 `location: null` | 页面用 `DEFAULT_ROUTE` 或种子数据兜底 |

---

## 7. 协作规范（沿用原 TRD）

- 每人只在自己的 `dev-<代号>` 分支开发；合并到 `main` 只能由 zxj 执行。
- 提交时只 `git add` 自己名下的目录，**禁止 `git add .` / `git add -A`**。
- 提交信息格式：`类型(模块): 一句话说明`，例如 `feat(route): 接入高德真实驾车与步行耗时`。
- 提交前先 `git fetch origin`，再 `git pull --rebase origin main`。
- 需要新增地图接口：群里说明用途和字段 → zxj 在 `travel-server/` 实现 → zxj 在 `utils/api.js` 加方法 → zxj 更新 `docs/api.md` 并通知使用方。**任何人不得自行修改 `utils/api.js`。**
- 任何人不得到高德控制台为项目创建第二个 key，也不得把 key 发给队友；key 由 zxj 一人保管。

---

## 8. 收工检查清单（每人只勾自己适用的项）

- [ ] 调用地图接口前先判断了 `api.amap.config()` 的 `configured`。
- [ ] 所有地图调用都有 `try/catch`，失败能回退到本地数据或估算值。
- [ ] 坐标按 `经度,纬度` 传入，收到的是 `{lng, lat}` 对象，没有把两者顺序弄反。
- [ ] 没有在原代码里保留「步行 = 驾车 × 2.1」这类估算逻辑并声称是真实数据。
- [ ] 没有把 key 写进任何文件、注释、文档或截图。
- [ ] 没有直连 `restapi.amap.com`，没有新增 `wx.request`。
- [ ] 没有修改 `utils/api.js`、`app.json`、`app.js`、`app.wxss`、`custom-tab-bar/`、`docs/**` 或后端文件。
- [ ] `git status` 确认无越界文件，提交信息符合格式。

---

## 9. 风险与约束

| 风险 | 应对 |
|---|---|
| key 泄露导致额度被盗用 | 只放后端环境变量；仓库里只有占位符；真机阶段配置域名白名单 |
| 个人 key 有 QPS 与日调用上限 | 5 分钟内存缓存；页面不轮询；调用只在用户主动操作时触发 |
| 高德服务不可用或网络不通 | 7 个接口全部可降级，原有估算与种子数据保留 |
| 选用了错误类型的 key | 必须选「Web服务」；启动日志和 `config()` 只能验证是否配置，不能验证类型，首次调用若报权限错误先检查平台类型 |
| 地图数据合规 | 只使用白名单服务商；不采集、存储或公开他人位置数据；个人打卡坐标仅本地私有保存 |
| 阶段依赖 | 阶段 1–3 的代码可以先写并用 `config()` 分流，不阻塞于 zxj 配 key；但真实数据验收必须在 key 配好后进行 |

---

## 10. 变更记录

| 日期 | 变更 | 记录人 |
|---|---|---|
| 2026-11-24 | 初版：确立后端代理架构、7 个接口契约、文件所有权、五人分阶段任务、降级约定与验收标准 | zxj |
