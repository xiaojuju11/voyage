// Voyage 后端入口 —— 零依赖，node server.js 直接启动
// 默认 http://localhost:3000；所有配置见 server/config.js 与 server/.env.example

const http = require('node:http');
const crypto = require('node:crypto');
const dns = require('node:dns');
const fs = require('node:fs');
const path = require('node:path');
// Windows 热点/代理环境下部分国内上游（如高德）优先返回 IPv6 易触发超时，统一改为 IPv4 优先
try { dns.setDefaultResultOrder('ipv4first'); } catch (_) {}
const config = require('./config');
const { dispatch, getSharedTrip } = require('./routes');
const { serveShare } = require('./share-page');
const { ok, fail } = require('./http-utils');
const { isMockMode } = require('./auth');
const { keyConfigured } = require('./amap');
const { db } = require('./db');

const PORT = config.PORT;

// ---------- 结构化日志（单行 JSON，便于 grep / 采集；绝不打印 token 与隐私） ----------
function log(level, msg, fields) {
  if (level === 'info' && !config.LOG_REQUESTS) return;
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    msg,
    ...(fields || {})
  });
  if (level === 'error') console.error(line);
  else console.log(line);
}

const AVATAR_DIR = config.AVATAR_DIR;
const ITEM_MEDIA_DIR = config.ITEM_MEDIA_DIR;
const AVATAR_MIME = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
};

function serveLocalImage(res, dir, filename, notFoundMsg) {
  if (!/^[a-zA-Z0-9_-]+\.(jpg|png|webp|gif)$/.test(filename)) {
    return fail(res, notFoundMsg, 404, 404);
  }
  const fullPath = path.join(dir, filename);
  if (!fs.existsSync(fullPath)) return fail(res, notFoundMsg, 404, 404);
  const data = fs.readFileSync(fullPath);
  const mime = AVATAR_MIME[path.extname(filename).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': data.length,
    'Cache-Control': 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(data);
}

// ---------- CORS ----------
function corsHeaders(req) {
  const origin = req.headers.origin || '';
  const allowAll = config.CORS_ORIGINS.includes('*');
  const allowed = allowAll ? '*' : (config.CORS_ORIGINS.includes(origin) ? origin : config.CORS_ORIGINS[0]);
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Vary': 'Origin'
  };
}

// ---------- 就绪检查：确认数据库连接可用（健康检查只表示进程活着） ----------
function readyCheck() {
  try {
    db.prepare('SELECT 1 AS ok').get();
    return true;
  } catch (e) {
    log('error', 'ready check failed', { error: e && e.message });
    return false;
  }
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const requestId = crypto.randomBytes(6).toString('hex');
  let u;
  try {
    u = new URL(req.url, 'http://localhost');
  } catch {
    return fail(res, '请求地址无效', 400, 400);
  }
  const pathname = u.pathname;
  const shared = pathname.startsWith('/s/') || pathname.startsWith('/api/share/');
  res.setHeader('Cache-Control', 'no-store');
  const query = Object.fromEntries(u.searchParams.entries());
  res.setHeader('X-Request-Id', requestId);
  Object.entries(corsHeaders(req)).forEach(([k, v]) => res.setHeader(k, v));

  // 健康检查（不需要登录，便于队友确认服务活着）
  if (req.method === 'GET' && pathname === '/api/health') {
    return ok(res, { status: 'up', mockLogin: isMockMode, time: new Date().toISOString() });
  }

  // 就绪检查（数据库可用才算 ready，供部署探活）
  if (req.method === 'GET' && pathname === '/api/ready') {
    const ready = readyCheck();
    return ready ? ok(res, { ready: true }) : fail(res, '依赖未就绪', 503, 503);
  }

  // CORS 预检
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  try {
    if (req.method === 'GET' && pathname.startsWith('/uploads/avatars/')) {
      return serveLocalImage(res, AVATAR_DIR, pathname.slice('/uploads/avatars/'.length), '头像不存在');
    }
    if (req.method === 'GET' && pathname.startsWith('/uploads/items/')) {
      return serveLocalImage(res, ITEM_MEDIA_DIR, pathname.slice('/uploads/items/'.length), '图片不存在');
    }
    if (req.method === 'GET' && pathname.startsWith('/s/')) {
      const code = pathname.slice(3).replace(/\/$/, '').toLowerCase();
      return serveShare(res, () => getSharedTrip({ params: [code] }));
    }
    const handled = await dispatch(req, res, pathname, query);
    if (!handled) fail(res, '接口不存在: ' + pathname, 404, 404);
  } catch (error) {
    log('error', 'request failed', { requestId, error: error.message });
    if (!res.headersSent) fail(res, '服务暂时不可用', 500, 500);
    else res.end();
  } finally {
    log('info', 'request', {
      requestId,
      method: req.method,
      path: shared ? '/share/[redacted]' : pathname,
      status: res.statusCode,
      ms: Date.now() - started
    });
  }
});

// 避免 Node 默认 5s keepAliveTimeout 与客户端连接池竞态触发 ECONNRESET，同时也适配大模型长耗时请求
server.keepAliveTimeout = 65000;
server.headersTimeout = 70000;
server.requestTimeout = 120000;

if (require.main === module) server.listen(PORT, () => {
  log('info', 'server started', { ...config.summary(), url: `http://localhost:${PORT}` });
  console.log(`[voyage-server] 已启动: http://localhost:${PORT}`);
  console.log(`[voyage-server] 登录模式: ${isMockMode ? '开发 mock（无需微信凭证）' : '微信 code2session 真实流程'}`);
  console.log(`[voyage-server] 高德代理: ${keyConfigured() ? '已配置 AMAP_KEY' : '未配置 AMAP_KEY（/api/amap/* 会返回明确错误，前端走兜底）'}`);
  console.log(`[voyage-server] 助手: ${config.LLM_API_KEY ? '已配置大模型' : '规则回复（配置 LLM_API_KEY 可启用真实大模型）'}`);
  console.log(`[voyage-server] 健康检查: http://localhost:${PORT}/api/health`);
  console.log(`[voyage-server] 就绪检查: http://localhost:${PORT}/api/ready`);
});

// ---------- 优雅停机：先停止接新请求，再关闭数据库，最后退出 ----------
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('info', 'server shutting down', { signal });
  server.close(() => {
    try { db.close(); } catch (e) { /* 已关闭则忽略 */ }
    log('info', 'server stopped', { signal });
    process.exit(0);
  });
  // 兜底：8 秒后强制退出，避免长连接卡住
  const timer = setTimeout(() => process.exit(0), 8000);
  timer.unref();
}
if (require.main === module) {
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

module.exports = server;
