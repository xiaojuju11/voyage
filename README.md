# Travel Planner（行记 · 旅行规划微信小程序）

基于微信小程序原生框架与零依赖 Node.js（原生 `http` + `node:sqlite`）后端实现的旅行规划系统，支持行程管理、日程安排、AI 智能规划、随行助手、路线规划、行前清单、旅行笔记、多人预算分摊结算与灵感景点收藏。

---

## 一、环境要求

- **Node.js**：`>= 22.5.0`（使用了内置 `node:sqlite` 模块，服务端**零第三方 npm 依赖**）
- **微信开发者工具**：推荐基础库 `3.17.5`（已在 `project.config.json` 中预设）

---

## 二、本地快速启动（课程演示 / 验收推荐流程）

### 1. 启动后端服务

```powershell
cd server
node --no-warnings server.js
# 或使用 npm script：
npm start
```

- 默认监听 `http://localhost:3000`（可通过 `server/.env` 中的 `PORT` 调整）。
- 首次启动会自动创建并初始化 SQLite 数据库（默认位于 `server/data/voyage.db`），自动写入内置公共灵感景点种子数据；个人行程默认为空，演示前可在小程序端新建 1~2 条示例行程。
- 如需重置数据库，可在 `server/` 目录下执行：
  ```powershell
  npm run init-db
  # 等价于 node --no-warnings db.js --reset
  ```
- 启动后可访问以下接口确认状态：
  - 健康检查：`GET http://localhost:3000/api/health`
  - 就绪检查：`GET http://localhost:3000/api/ready`

### 2. 环境变量说明（可选）

后端支持零配置启动。不创建 `server/.env` 时会自动启用内置开发降级模式：
- 未配置 `WX_APPID` / `WX_APPSECRET`：自动降级为开发模式登录（`mock-dev-user`）；
- 未配置 `AMAP_KEY`：天气、POI 搜索与路线规划回退到内置降级逻辑；
- 未配置 `LLM_*`（如 `LLM_API_KEY`）：AI 规划与随行助手使用内置模拟响应。

如需启用真实微信登录、高德地图或外部大模型服务，可复制模板并按需填写：

```powershell
Copy-Item server\.env.example server\.env
```

> `server/.env` 已在 `.gitignore` 中排除，不会随代码提交。

### 3. 导入微信开发者工具并运行

1. 打开 **微信开发者工具** -> **导入项目**，选择本仓库根目录（包含 `project.config.json`）。
2. 确认工具右上角 **「详情」->「本地设置」** 中已勾选 **「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」**（`project.config.json` 中已预设 `urlCheck: false`）。
3. 确认 [utils/api.js](utils/api.js) 中的 `USE_LOCAL = true`（当前默认开启）。在模拟器中运行时会自动优先连接 `http://localhost:3000` / `http://127.0.0.1:3000`。

### 4. 真机扫码预览（同一局域网）

如需在手机微信中扫码预览/演示本地后端效果：

1. 确保手机与电脑处于同一 Wi-Fi / 局域网，并确保系统防火墙允许访问 `3000` 端口。
2. 在电脑终端执行 `ipconfig` 查看当前局域网 IPv4 地址。
3. 在项目根目录新建 `utils/dev-host.local.js`（该文件已加入 `.gitignore`，不会上传个人局域网 IP）：
   ```js
   module.exports = 'http://你的局域网IP:3000';
   ```
4. 在微信开发者工具点击 **「预览」** 生成二维码，使用手机微信扫码并在右上角胶囊菜单打开调试模式即可连入本地后端。

---

## 三、项目结构

```text
travel-planner/
├── app.js / app.json / app.wxss   # 小程序入口、19 个页面路由与全局设计样式
├── project.config.json            # 开发者工具配置与上传忽略规则
├── custom-tab-bar/                # 自定义 4 标签底部导航栏
├── components/                    # 公共组件（empty、loading、page-head）
├── pages/                         # 业务页面（首页、行程、AI规划、预算、日历、清单、笔记、收藏等）
├── utils/                         # 请求封装与本地主机回退(api.js)、登录态(auth.js)、导航防重入(nav.js)、缓存(trip.js)
├── server/                        # 零依赖 Node.js HTTP + node:sqlite 后端与单元测试
└── docs/api.md                    # 后端 HTTP 接口文档（53 个业务接口 + 2 个系统接口）
```

---

## 四、测试与校验

### 运行后端单元测试

```powershell
Get-ChildItem server\*.test.js | ForEach-Object { node --no-warnings $_.FullName }
```

### 运行端到端冒烟测试

冒烟测试会自动在独立端口 `3311` 与临时数据库上启动测试实例，不影响正在运行的开发数据库：

```powershell
node --no-warnings server\run-smoke.js
```

> 注：冒烟测试中的外部高德实时 POI 用例依赖外网连通性；若处于离线或外网受限环境，仅该外部请求用例会报错，其余本地接口用例可正常校验。
