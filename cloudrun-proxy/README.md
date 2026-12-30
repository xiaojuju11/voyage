# 微信云托管免备案网关（方案 B1）

本目录是一个零依赖 Node 22 反向代理容器，用于在**无需购买国内域名、无需等待 ICP 备案**的情况下，通过微信小程序官方私有通道 `wx.cloud.callContainer` 访问你阿里云 ECS 上运行的 `server/`（保留阿里云本地 SQLite 持久化数据库）。

## 部署步骤

### 1. 先在阿里云 ECS 上跑起 `server/`
- 在阿里云安全组入方向放行 `3000` 端口（或仅放行微信云托管出口 IP）。
- 确认 `http://你的ECS公网IP:3000/api/ready` 返回 `{"code":0,"data":{"ready":true},"message":"ok"}`。

### 2. 在微信云托管部署本容器
1. 登录微信公众平台 → 左侧「云托管」→ 开通首个环境（新环境送 3 个月免费额度），记下 **环境 ID**（如 `prod-xxxxxxxx`）。
2. 新建服务（例如服务名填 `voyage-api`）：
   - **代码源**：上传本目录 `cloudrun-proxy/`（或绑定 Git 仓库并将目标目录/Dockerfile 路径设为 `cloudrun-proxy`）。
   - **端口**：`80`
   - **环境变量**：添加 `UPSTREAM_ORIGIN=http://你的ECS公网IP:3000`（例如 `http://120.26.186.48:3000`）。
   - **扩缩容**：最小实例 `0`（省额度，冷启动约 1~2 秒）或 `1`（零冷启动）。
3. 部署成功后，打开「服务设置 → 微信云存储 / 对象存储」，确认默认存储读写权限允许小程序用户上传自己的图片（用于头像与打卡/笔记配图）。

### 3. 本地打包云托管版小程序并上传
在仓库根目录运行：

```powershell
$env:RELEASE_CLOUD_ENV="你的云托管环境ID"
$env:RELEASE_CLOUD_SERVICE="voyage-api"
npm --prefix server run build:cloud
```

打开微信开发者工具 → **导入项目** → 选择生成的 `server/dist/voyage-xxxxxx` 目录 → 点「上传」→ 在 `mp.weixin.qq.com` 设为体验版或提交审核即可（**无需配置 `request合法域名`**）。
