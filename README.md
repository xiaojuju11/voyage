<div align="center">

# Travel Planner · 行记

**基于微信小程序原生框架与零依赖 Node.js 后端实现的旅行规划系统**

<p>
  <img src="https://img.shields.io/badge/WeChat_MiniProgram-v3.17.5-07C160?style=flat-square&logo=wechat&logoColor=white" alt="WeChat MiniProgram v3.17.5" />
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.5.0-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js >= 22.5.0" />
  <img src="https://img.shields.io/badge/Dependencies-Zero_npm-566B3E?style=flat-square" alt="Zero npm dependencies" />
  <img src="https://img.shields.io/badge/Storage-node%3Asqlite-2F4E30?style=flat-square" alt="node:sqlite" />
  <img src="https://img.shields.io/badge/APIs-55_HTTP_Endpoints-3B6E52?style=flat-square" alt="55 HTTP Endpoints" />
  <img src="https://img.shields.io/badge/Unit_Tests-99_Passed-2EA043?style=flat-square" alt="99 Unit Tests Passed" />
</p>

<p>
  <strong>简体中文</strong> | <a href="./docs/README.en.md">English</a>
</p>

</div>

---

## 核心功能

| 模块 | 页面路由 | 功能说明 |
| :--- | :--- | :--- |
| **行程与日程** | `index` / `trips` / `trip-detail` / `trip-edit` / `calendar` | 多行程管理、每日时间轴安排、住宿记录、日历视图与经纬度校验 |
| **AI 规划与助手** | `ai-plan` / `assistant` | 结构化多日行程生成与行程问答，外部不可用时自动降级城市攻略库/规则引擎 |
| **路线与灵感地点** | `route` / `favorites` / `spot-detail` | 基于高德代理的驾车/步行路线、地理编码、城市天气与景点收藏分页浏览 |
| **预算与分摊结算** | `budget` / `expense-edit` / `settlement` | 预算汇总、分类记账、均摊/按份额/自定义金额分摊、垫付人与还款冲抵 |
| **清单笔记与分享** | `checklist` / `notes` / `share` / `share-poster` | 行前清单模板一键套用、按天备忘录、脱敏只读分享链接与纯 JS 二维码生成 |

---

### 查找景点并加入行程

从首页或「发现 → 找景点」搜索城市或景点名，点「加入行程」选择行程和日期。从行程详情进入时优先选中当天。已有收藏在「发现 → 我的收藏」。

- 未配置高德时，搜索服务使用 SQLite 地点库和项目内置攻略。种子数据中的「本地参考」为演示值，不代表在线用户评价。没有评分的景点显示「暂无评分」。
- 配置服务端 AMAP_KEY 并重启后端后，景点搜索使用高德 Web 服务 POI 2.0（/v5/place/text），取返回的 business.rating 和照片。未识别的城市会尝试地理编码。在微信小程序正式环境使用远程照片时需要配置对应的合法下载域名。高德无结果或不可用时回退到地点库。
- 联调回归可运行 node --no-warnings server/scenic.test.js，使用内存数据库和模拟的高德响应。

## 环境要求

- **Node.js**：`>= 22.5.0`（使用内置 `node:sqlite`，服务端**零第三方 npm 依赖**）
- **微信开发者工具**：推荐基础库 `3.17.5`（已在 [project.config.json](project.config.json) 中预设）

---

## 本地快速启动

### 1. 启动后端服务

```powershell
cd server
node --no-warnings server.js
# 或使用 npm script：
npm start
```

- 默认监听 `http://localhost:3000`（可通过 `server/.env` 中的 `PORT` 调整）。
- 首次启动会自动创建并初始化 SQLite 数据库（默认位于 `server/data/voyage.db`），自动写入内置公共灵感景点种子数据；个人行程默认为空，演示前可在小程序端新建 1~2 条示例行程。
- 如需重置数据库，可在 `server/` 目录下执行 `npm run init-db`（即 `node --no-warnings db.js --reset`）。
- 启动后可访问以下接口确认状态：
  - 健康检查：`GET http://localhost:3000/api/health`
  - 就绪检查：`GET http://localhost:3000/api/ready`

### 2. 环境变量说明（可选）

后端支持零配置启动，未配置外部密钥时会自动切换至内置开发降级模式：

| 配置项 | 未配置时的默认行为 |
| :--- | :--- |
| `WX_APPID` / `WX_APPSECRET` | 自动降级为开发模式登录（`mock-dev-user`） |
| `AMAP_KEY` | 天气、POI 搜索与路线请求返回明确降级错误，前端跳过展示不白屏 |
| `LLM_API_KEY` | AI 规划与随行助手降级为内置城市攻略库与规则引擎响应 |
| `VISION_API_KEY` | 小红书配图优先使用视觉模型。未配置时，Windows 开发机可用本地中文 OCR 读取文字和编号 |

如需启用真实微信登录、高德地图或大模型能力，可复制模板 [server/.env.example](server/.env.example) 后按需填写：

```powershell
if (!(Test-Path server\.env)) { Copy-Item server\.env.example server\.env }
```

> `server/.env` 已由 `.gitignore` 忽略，不会随代码提交。

**小红书图文解析**　在「AI 旅行规划 → 解析攻略」粘贴公开分享链接，点「提取景点与路线」。预览时点「核对图文」逐张检查识别文字和站点顺序，确认后再导入。

- 识别地图箭头和颜色图例时，在 `server/.env` 选择模型，修改后重启后端。独立的 `VISION_API_KEY` 优先级最高，切换服务前请清空旧值。
  - [DeepSeek 图像理解](https://api-docs.deepseek.com/zh-cn/guides/vision/) 使用 `VISION_MODEL=deepseek-flash`，`VISION_BASE_URL` 留空即可使用官方地址。文本服务也使用 DeepSeek 官方接口时，视觉请求可以复用 `LLM_API_KEY`。
  - 千问默认使用 `VISION_MODEL=qwen3-vl-plus`。填写 `DASHSCOPE_API_KEY`，根据[百炼业务空间与地域](https://help.aliyun.com/zh/model-studio/base-url)设置 `VISION_BASE_URL`。
- Windows 开发环境默认启用本机中文 OCR，需要安装中文识别语言包。设 `XHS_LOCAL_OCR=0` 可以关闭。文字模式支持带编号或文字箭头的路线，无法判断纯图形连线。
- 模型调用可能消耗额度。启用视觉服务后会向其发送公开配图，文本模型接收正文与识别结果，高德接收城市和地点名。详见[接口说明](docs/api.md#小红书图文解析)。

### 3. 导入微信开发者工具并运行

1. 打开 **微信开发者工具** -> **导入项目**，选择本仓库根目录（包含 [project.config.json](project.config.json)）。
2. 确认工具右上角 **「详情」->「本地设置」** 中已勾选 **「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」**（配置中已预设 `urlCheck: false`）。
3. 开发模式下 [utils/backend.js](utils/backend.js) 默认不配置 `releaseUrl`（[utils/api.js](utils/api.js) 自动走本地模式），模拟器将优先连接 `http://localhost:3000` / `http://127.0.0.1:3000`。正式发布时执行：
   ```powershell
   $env:RELEASE_API_ORIGIN="https://你的正式域名"; npm --prefix server run build:client
   ```
   将生成的独立发布目录导入微信开发者工具上传。

### 4. 真机扫码预览（同一局域网）

1. 确保手机与电脑处于同一 Wi-Fi / 局域网，并在系统防火墙放行 `3000` 端口。
2. 在电脑终端运行 `ipconfig` 获取当前局域网 IPv4 地址。
3. 新建 `utils/dev-host.local.js`（已加入 `.gitignore`，不会提交个人局域网 IP）：
   ```js
   module.exports = 'http://你的局域网IP:3000';
   ```
4. 在微信开发者工具点击 **「预览」** 生成二维码，使用手机微信扫码并在右上角胶囊菜单开启调试模式即可联调本地后端。

---

## 项目结构

```text
travel-planner/
├── app.js / app.json / app.wxss   # 小程序入口、20 个页面路由与全局设计样式
├── project.config.json            # 开发者工具配置与上传忽略规则
├── custom-tab-bar/                # 自定义 4 标签底部导航栏
├── components/                    # 公共组件（app-button、app-icon、empty、loading、page-head）
├── styles/                        # 公共样式与共享双色矢量图标（shared.wxss、icons.wxss）
├── images/                        # 统一收口的插画、图标与配图资源
├── pages/                         # 主包 4 个 Tab 主页面
├── subpages/                      # 分包 16 个二级业务页面（带 preloadRule 预加载）
├── utils/                         # 请求封装与主机回退(api.js)、登录态(auth.js)、防连点导航(nav.js)、缓存(trip.js)
├── server/                        # 零依赖 Node.js HTTP + node:sqlite 后端与单元测试
└── docs/
    ├── README.en.md               # 英文版说明文档
    └── api.md                     # HTTP 接口文档（53 个业务接口 + 2 个系统接口）
```

---

## 测试与校验

### 运行全部后端单元测试（共 99 项）

```powershell
Get-ChildItem server\*.test.js | Sort-Object Name | ForEach-Object { node --no-warnings $_.FullName }
```

### 运行端到端冒烟测试

冒烟测试会自动在独立端口 `3311` 与临时数据库上启动测试实例，不影响正在运行的开发数据库：

```powershell
node --no-warnings server\run-smoke.js
```

> 注：`[12]` 中已配置 Key 后的实时高德 POI 校验依赖外网连通性；若处于离线或外网受限环境，高德与大模型接口会自动按 `502` / 本地规则降级，仅实时 POI 用例会提示外网请求失败。
