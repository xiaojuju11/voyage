# Voyage 导师评审需求整合与 5 人并行开发分工方案

> 目标：在不产生大规模 Git 冲突的前提下，由 **zxj、yzh、csh、ljy、py** 五人并行完成导师提出的 6 项新需求，并保持现有 **Editorial Field Guide（方向 B 轻分色）** 设计规范与零依赖后端架构。

---

## 一、6 项需求整合总览

| 编号 | 导师需求 | 现状评估（基于当前仓库） | 落地目标 | 负责人 |
| --- | --- | --- | --- | --- |
| **R1** | 酒店预订、吃饭美食纳入攻略规划 | `server/llm.js` 的 `category` 已支持 `餐饮`/`住宿`，但未强制规划三餐与住宿推荐，也无预订引导 | AI 生成与内置攻略显式包含**早/中/晚餐美食** + **住宿区域/酒店推荐**，展示高德评分/人均/电话，提供一键复制名称去预订或同步到「行程住宿」 | **yzh**（主）+ **zxj**（接口配合） |
| **R2** | 每个景点之间的距离标注 | 路线页已有总距离/耗时与分段请求，但图例列表和时间轴上没有逐段距离标签 | 路线图例列表与行程时间轴上，在相邻站点之间显示 **`约 2.4 公里 · 8 分钟`**（离线/无坐标时显示直线距离或隐藏） | **ljy**（路线页）+ **py**（时间轴） |
| **R3** | 高德地图加入骑行路线 | **`server/amap.js` 第 229 行存在真实接口 Bug**：写了 `/v3/direction/riding`，高德官方骑行接口实际为 **`/v4/direction/bicycling`**（返回 `errcode===0` 与 `data.paths`） | 修复后端骑行接口并补充单测；路线页新增 `骑行` Tab 与折线渲染 | **zxj**（后端）+ **ljy**（前端） |
| **R4** | 到达景点打卡并分享到广场 | 已有「好去处」社区（`posts` / `post_likes` / `post_comments`）和图片上传，但缺少地点打卡状态与联动发帖 | 新增 `day_items` 打卡字段与打卡弹层，支持定位/手动打卡、拍照、感言，并可一键同步生成「好去处」图文笔记 | **zxj**（后端）+ **csh**（组件/广场） |
| **R5** | 一天结束后可分享到广场 | 已有完整长图导出和 `post-edit`，但没有「当日结营总结」一键发帖 | 每天时间轴底部新增「今日结营 · 分享到好去处」入口，自动汇总当天已打卡地点、总里程与配图，编辑或一键发帖 | **zxj**（后端）+ **csh**（组件/广场）+ **py**（挂载） |
| **R6** | 已过路程置灰 + 实时定位到达 + 知晓已打卡 + 下一步安排 | 目前路线全为彩色、无实时定位、无打卡态与下一步引导 | 接入 `wx.getLocation` / 实时定位（`gcj02`）；**已走过路段折线变灰 `#9CA3AF`**；站点区分 `已打卡✓ / 到达中 / 待前往`；新增「下一步安排」卡片（距离/ETA/一键导航/一键打卡） | **ljy**（地图态）+ **py**（详情/首页态）+ **zxj**（权限/接口） |

---

## 二、共享契约（Day 1 先冻结，5 人据此并行开发）

### 1. 数据库字段扩展（由 `zxj` 在 `server/db.js` 一次性完成并先合入 `main`）

`day_items` 表新增列（`migrate()` 自动 `ALTER TABLE` 兼容旧库）：
```sql
checked_in_at   TEXT,             -- ISO/SQLite 时间，非空表示已打卡
checkin_lat     REAL,             -- 打卡定位纬度
checkin_lng     REAL,             -- 打卡定位经度
checkin_note    TEXT DEFAULT '',  -- 打卡感言
checkin_post_id INTEGER           -- 若同步发到广场，记录对应 posts.id
```

### 2. 新增 / 变更接口契约（由 `zxj` 实现）

| 方法与路径 | 说明 | 请求体 / 参数 | 返回 `data` 关键字段 |
| --- | --- | --- | --- |
| `GET /api/amap/direction?mode=riding` | 修复高德骑行接口（改调 `/v4/direction/bicycling`） | `origin`, `destination`, `mode=riding` | `{ mode: 'riding', paths: [{ distance, duration, steps: [{ instruction, distance, duration, path }] }] }` |
| `POST /api/items/:id/checkin` | 景点到达打卡（可选同步发帖） | `{ lat?, lng?, note?, images?, share_to_square?: boolean, title?, tags? }` | `{ item, post: object \| null }` |
| `DELETE /api/items/:id/checkin` | 取消打卡（不删已发帖子） | 无 | `{ item }` |
| `POST /api/days/:id/publish-summary` | 一天结束生成并发布总结帖到广场 | `{ title?, content?, images?, tags? }` | `post` 对象（同 `GET /api/posts/:id`） |
| `GET /api/planner/nearby-recommend`（可选） | 按城市返回餐饮/酒店高德推荐（或前端直接复用 `GET /api/amap/search`） | `city`, `type=food\|hotel` | `{ list: [{ id, name, address, tel, cost, rating, location }] }` |

### 3. `utils/geo.js` 共享工具（由 `ljy` 新建）
- `haversineMeters(a, b)`：球面距离（米）
- `formatMeters(m)`：`850 米` / `2.4 公里`
- `isArrived(current, target, radiusMeters = 250)`：判断是否到达景点范围

### 4. `components/checkin-sheet` 组件契约（由 `csh` 新建）
- Properties：`visible`, `mode`（`'checkin' | 'day-summary'`）, `item`（当前地点）, `day`（当天信息，含 `plans` 与已打卡统计）, `city`
- Events：`bind:close`、`bind:success`（`e.detail = { item, post }`）

### 5. `app.json` 定位权限（由 `zxj` 一次性添加）
```json
"permission": {
  "scope.userLocation": {
    "desc": "用于实时判断当前位置、提示已到达景点并计算到下一站的距离"
  }
},
"requiredPrivateInfos": ["getLocation", "startLocationUpdate"]
```

---

## 三、5 人详细分工与独占文件清单

> **协作方式（直接提交到 `main`）**：本方案按文件独占拆分，**所有人统一在 `main` 分支开发并直接提交推送**，不用另开功能分支。每次提交前务必先执行：
> ```powershell
> git pull --rebase
> git add <仅自己负责的文件>
> git commit -m "feat(<名字>): 简要说明"
> git push
> ```
> 不要执行 `git add -A`，也不要修改他人独占的文件。

### 1. zxj（你）—— 架构总控 + 后端接口 + 骑行代理修复 ✅ 已完成
- **独占文件**：
  - `server/db.js`
  - `server/amap.js`、`server/amap.test.js`
  - `server/routes.js`
  - `utils/api.js`
  - `app.json`
- **任务清单**：
  1. [x] 在 `server/db.js` 的 `day_items` 增加 5 个打卡字段，并同步更新 `formatDayItem` 返回结构（确保 `listDays`、`listItems`、`addItem`、`updateItem`、`reorderDay`、`saveDayOrder` 都返回打卡字段）。
  2. [x] 修复 `server/amap.js` 的 `riding` 分支：改调 `/v4/direction/bicycling`，兼容 `errcode === 0` 与 `data.paths` 并归一到现有 `normalizePath` 格式；补写 `server/amap.test.js` 骑行单测。
  3. [x] 实现 `POST /api/items/:id/checkin`、`DELETE /api/items/:id/checkin`、`POST /api/days/:id/publish-summary`（自动汇总当日已打卡地点名、各站图片备注，生成 `posts` 记录）。
  4. [x] 更新 `utils/api.js`：`api.trips.checkin`、`api.trips.uncheckin`、`api.trips.publishDaySummary`。
  5. [x] 在 `app.json` 配置 `permission.scope.userLocation` 与 `requiredPrivateInfos`。
- **提交方式**：直接提交到 `main`（已完成，其余 4 人 `git pull` 后即可直接开工）。
- **验收标准**：`:memory:` 单测覆盖骑行解析、打卡/取消、同步发帖、单日结营发帖 4 条链路全绿。

### 2. yzh —— R1 酒店预订与美食餐饮融入攻略规划
- **独占文件**：
  - `server/llm.js`
  - `server/city-guides.js`
  - `subpages/ai-plan/*`
- **任务清单**：
  1. 优化 `server/llm.js` 的 `PLAN_SYSTEM` Prompt：明确要求每天安排 **早餐/午餐/晚餐推荐**（`category: "餐饮"`）与 **住宿推荐**（`category: "住宿"`，含区域建议与人均参考，不编造实时房价）。
  2. 补充 `server/city-guides.js` 热门城市的兜底餐饮/住宿条目（无 LLM key 或超时降级时也能规划出吃住）。
  3. 改造 `subpages/ai-plan/*`：
     - 新增偏好开关：`包含美食推荐`、`包含住宿建议`（默认开启）。
     - 预览卡片里对 `餐饮`/`住宿` 使用方向 B 暖琥珀/柔紫标签区分，并支持点开「搜附近真实酒店/餐厅」（直接复用现有 `api.amap.search`）。
     - 对酒店项提供「复制店名去预订」（提示可在美团/携程/高德预订）+「设为本行程住宿」（调用现有 `api.stays.save`），对美食项展示人均/地址/电话/导航。
- **提交方式**：直接提交到 `main`（提交前 `git pull --rebase`，仅 `git add` 以上独占文件）。
- **验收标准**：AI 生成与城市兜底规划结果中均包含餐饮与住宿项；酒店支持一键写入行程住宿；无支付/虚假下单逻辑。

### 3. ljy —— R2 地图站间距离 + R3 骑行前端 + R6 已过路程置灰与实时定位
- **独占文件**：
  - `utils/geo.js`（新建）
  - `subpages/route/model.js`
  - `subpages/route/route.js`
  - `subpages/route/route.wxml`
  - `subpages/route/route.wxss`
- **任务清单**：
  1. 新建 `utils/geo.js`（球面距离计算、距离格式化、到达阈值判定）。
  2. 在 `subpages/route/model.js` 的 `MODES` 增加 `{ key: 'bike', label: '骑行', icon: 'bike' }`；`route.js` 的 `API_MODE` 增加 `bike: 'riding'`。
  3. **R2 站间距离标注**：把每一段请求到的 `distanceMeters` / `durationSec` 挂到图例列表相邻两个站点之间（无高德数据时用 `haversineMeters` 标注「直线约 X km」），确保每一段都清晰可见。
  4. **R6 已过路程置灰**：根据 `stop.checked_in_at` 判断路段状态：
     - 两端（或终点）均已打卡的 `polyline` 段统一改为**灰色 `#9CA3AF`**（`dottedLine: false`），并把图例圆点/连线也置灰显示 `✓`。
     - 剩余未走路段保留原有高对比度按天配色。
  5. **R6 实时定位与到达提醒**：接入 `wx.getLocation({ type: 'gcj02' })`（及开启后可选 `startLocationUpdate` 监听，拒绝权限时优雅降级），显示当前位置标点；进入下一站 250 米内时顶部高亮提示「已到达 XX，可打卡」；页面内展示「下一步安排」摘要条（距当前位置 X km + 一键导航）。
- **提交方式**：直接提交到 `main`（提交前 `git pull --rebase`，仅 `git add` 以上独占文件）。
- **验收标准**：驾车/步行/骑行三模式可切换并出折线；每段距离有标注；已打卡路段变灰；模拟器用模拟位置能触发距离计算与到达提示。

### 4. csh —— R4 景点打卡弹层 & R5 单日结营分享到广场
- **独占文件**：
  - `components/checkin-sheet/*`（新建通用组件）
  - `subpages/post-edit/*`
  - `subpages/post-detail/*`
  - `pages/favorites/*`
- **任务清单**：
  1. 新建 `components/checkin-sheet/` 通用底部弹层组件，支持两种模式：
     - `mode="checkin"`（到达打卡）：展示景点名、定位状态（自动拉一次 `getLocation` 或允许手动打卡）、打卡感言输入框、配图上传（复用 `utils/image.js` + `api.uploads.image`），以及 **「同步分享到好去处广场」开关**（默认开），提交调 `api.trips.checkin`。
     - `mode="day-summary"`（一天结束分享）：自动预填标题（如「贵阳 D1 结营总结」）、收集当日所有已打卡站点与配图，用户可改文案/标签，点击发布调 `api.trips.publishDaySummary` 并跳转查看帖子。
  2. 优化 `pages/favorites/`「好去处」卡片：支持区分并展示来自「打卡」或「结营总结」的帖子角标（如 `打卡` / `D1 总结`），可直达关联行程。
  3. 检查 `subpages/post-detail/`：打卡/总结帖点击关联行程能正常跳转（公开进 `guide-detail`，本人进 `trip-detail`）。
- **提交方式**：直接提交到 `main`（提交前 `git pull --rebase`，仅 `git add` 以上独占文件）。
- **验收标准**：打卡能同时完成记录与发帖；单日结营能一键带图生成广场帖子；拒开定位权限也能手动打卡成功。

### 5. py —— R2 时间轴站间距离 + R6 详情页打卡态/下一步卡 + 图标与联调验收
- **独占文件**：
  - `subpages/trip-detail/*`
  - `pages/index/*`（仅做「下一步安排」联动，不动其他模块）
  - `styles/icons.wxss`（补充 `icon-bike`、`icon-check-circle`、`icon-nav`）
- **任务清单**：
  1. 在 `styles/icons.wxss` 补齐 `bike`（骑行）、`check-circle`（已打卡）、`nav`（定位/下一步）矢量图标，保持 Lucide 1.65px 线稿风格。
  2. 在 `subpages/trip-detail`：
     - 时间轴相邻站点之间显示轻量站间距离标签（如 `↓ 约 2.1 km · 8 分钟`）。
     - 每条时间轴项展示状态：`已打卡`（灰字 + 绿色/灰勾，支持点击撤销）或 `打卡` 按钮（打开 `csh` 的 `<checkin-sheet mode="checkin">`）。
     - 页面顶部新增紧凑 **「下一步安排」卡**（自动找当天首个未打卡且未过时的站点，显示距当前位置直线距离、计划时间、一键去「导航」/「打卡」）。
     - 当天时间轴底部新增 **「一天结束了？分享到好去处」** 结营卡片（展示 `已打卡 X / Y 站`，点击打开 `<checkin-sheet mode="day-summary">`）。
  3. 在 `pages/index` 首页「今日路线」提示条联动展示进行中行程的「下一步待打卡地点」。
  4. **联调与小测试验收**：按第 四 节清单逐项验证全链路、真机定位权限与 `node server/check-client.js` 编译零报错。
- **提交方式**：直接提交到 `main`（提交前 `git pull --rebase`，仅 `git add` 以上独占文件）。
- **验收标准**：时间轴清晰区分已打卡与待前往；下一步卡片和结营分享按钮闭环可用；微信编译器 `wcc`/`wcsc` 零报错。

---

## 四、推荐排期（全部直接在 `main` 推进）

| 阶段 | 时间建议 | 动作 |
| --- | --- | --- |
| **Phase 0：契约先行 ✅** | 已完成 | **zxj** 已完成 `db.js` 扩展 + `amap.js` 骑行修复 + 打卡/结营接口 + `api.js` + `app.json` 权限；其余 4 人 `git pull` 最新 `main` 即可开工 |
| **Phase 1：4 人并行提交 `main`** | 第 1~3 天 | - **yzh**：R1 食宿规划与高德周边推荐<br>- **ljy**：`utils/geo.js` + R2/R3 骑行与站间距离 + R6 置灰与定位<br>- **csh**：`<checkin-sheet>` 组件 + 广场展示优化<br>- **py**：图标补充 + 时间轴距离 + 下一步卡片与结营入口（可先接好 props 等 `csh` 的组件提交即连通） |
| **Phase 2：联调验收** | 第 4 天 | 所有人 `git pull` 后，由 **py** + **zxj** 跑一轮定向单测、`node server/check-client.js` 编译检查和真机体验版验收 |

---

## 五、联调与提审注意点

1. **高德骑行接口兼容性**：`/v4/direction/bicycling` 的成功码是 `errcode === 0`（不是 `status === '1'`），返回路径在 `data.paths`（不是 `route.paths`），`zxj` 需做独立解析分支，别沿用 `call()` 里的 `status !== '1'` 校验。
2. **定位权限降级**：微信审核和模拟器测试时可能出现拒绝定位或无 GPS 信号，**打卡功能必须支持「无定位手动打卡」**，不能因定位失败就卡死按钮。
3. **酒店预订合规**：小程序内**不要做虚假预订/假支付弹窗**；展示真实高德信息（评分、地址、电话）并支持一键复制酒店名去美团/携程或拉起高德地图导航。
4. **分支与保密**：每人本地只保留自己的 `server/.env`（绝不提交 Git）；不要擅自覆盖 `project.config.json` 里的团队统一 AppID（`wxe144e2091856c997`）。
