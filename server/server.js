// Voyagr 后端入口 —— 零依赖，node server.js 直接启动
// 默认 http://localhost:3000；可用 PORT 环境变量覆盖

const http = require('node:http');
const { dispatch } = require('./routes');
const { ok, fail } = require('./http-utils');
const { isMockMode } = require('./auth');
const { keyConfigured } = require('./amap');

const PORT = Number(process.env.PORT || 3000);

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = u.pathname;
  const query = Object.fromEntries(u.searchParams.entries());

  // 健康检查（不需要登录，便于队友确认服务活着）
  if (req.method === 'GET' && pathname === '/api/health') {
    return ok(res, { status: 'up', mockLogin: isMockMode, time: new Date().toISOString() });
  }

  // CORS 预检
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS'
    });
    return res.end();
  }

  const handled = await dispatch(req, res, pathname, query);
  if (!handled) fail(res, '接口不存在: ' + pathname, 404, 404);
});

server.listen(PORT, () => {
  console.log(`[voyagr-server] 已启动: http://localhost:${PORT}`);
  console.log(`[voyagr-server] 登录模式: ${isMockMode ? '开发 mock（无需微信凭证）' : '微信 code2session 真实流程'}`);
  console.log(`[voyagr-server] 高德代理: ${keyConfigured() ? '已配置 AMAP_KEY' : '未配置 AMAP_KEY（/api/amap/* 会返回明确错误，前端走兜底）'}`);
  console.log(`[voyagr-server] 健康检查: http://localhost:${PORT}/api/health`);
});
