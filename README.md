# travel-planner 旅游规划小程序

5 人团队项目。AppID 由管理员（郑小君）注册并维护，代码通过本 Git 仓库协作。

## 分工表

| 成员 | 负责范围 | 页面目录 |
|---|---|---|
| 成员1 | 首页：推荐目的地、搜索 | `pages/index/` |
| 成员2 | 攻略：列表 + 详情 | `pages/guide/`（详情放 `pages/guide/detail.*`） |
| 成员3 | 行程：创建行程、按天安排 | `pages/plan/` |
| 成员4 | 我的：微信登录、收藏、我的行程 | `pages/profile/` |
| 成员5（技术负责人） | 自建后端 API、数据库、`utils/api.js` 维护、合并代码 | 仓库外另建 `travel-server/` |

约定：**只改自己名下的目录**。全局文件 `app.json`、`app.js`、`utils/`、`project.config.json` 由技术负责人统一维护，别人要改先在群里说。

## 新成员上手（5 分钟）

1. 安装 [Git](https://git-scm.com) 和微信开发者工具（稳定版）
2. 克隆仓库：`git clone <仓库地址>`
3. 打开微信开发者工具 → 导入项目 → 选择本文件夹（就是 `app.json` 所在目录）
4. AppID：管理员已写进 `project.config.json` 的 `appid` 字段，会随仓库同步，不用自己填；没有权限时先用「测试号」打开
5. 编译能看到 4 个空白 Tab 页（首页/攻略/行程/我的）即环境正常

## 后端约定（成员5）

- 后端基地址只写在 `utils/api.js` 的 `BASE_URL`，全组通过 `api.get('/xxx')`、`api.post('/xxx')` 调用
- 本地开发调试：开发者工具右上角「详情 → 本地设置 → 不校验合法域名」勾上后，可以请求 `http://localhost:3000`
- 真机/体验版：管理员在 mp.weixin.qq.com「开发管理 → 开发设置 → 服务器域名」把后端 HTTPS 域名加进 request 合法域名（必须是 HTTPS + 备案域名）
- 接口文档放在 `docs/api.md`，接口定一个写一个，全员照文档开发

## Git 约定

- 分支：`main` 为主干；每人用自己的分支 `dev-<名字拼音>` 开发，完成后合并回 `main`
- 提交信息用一句话写清做了什么，例如 `feat(guide): 攻略列表接口对接`
- push 前先 `git pull --rebase`，避免无谓冲突
- `project.private.config.json` 已在 `.gitignore` 里，**不要**强制提交

## 目录说明

```
travel-planner/
├── app.js / app.json / app.wxss   全局入口、页面注册、全局样式
├── project.config.json            项目配置（appid 在这里）
├── utils/api.js                   全组共用的后端请求封装
├── components/                    公共组件（需要时再建）
├── images/tabbar/                 底部导航图标（81px png，要加图标时放这里）
└── pages/                         4 个 Tab 页，各成员各管一个目录
```
