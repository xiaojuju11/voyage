'use strict';
// 微信云托管免备案反向代理容器（零依赖）
// 将小程序 wx.cloud.callContainer 请求转发到你自己的阿里云 ECS 后端（保留 SQLite 持久化数据）。
// 环境变量：
//   UPSTREAM_ORIGIN  必填，例如 http://120.26.186.48:3000
//   PORT             可选，默认 80（微信云托管默认容器端口）
//   UPSTREAM_TIMEOUT 可选，默认 120000（毫秒，兼容 AI 规划与图文解析）

const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');

try { dns.setDefaultResultOrder('ipv4first'); } catch (_) {}

const HOP_HEADERS = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailers', 'transfer-encoding', 'upgrade', 'host'
]);

function normalizeUpstream(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) throw new Error('请配置环境变量 UPSTREAM_ORIGIN（例如 http://120.26.186.48:3000）');
  const u = new URL(s);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('UPSTREAM_ORIGIN 必须是 http:// 或 https:// 地址');
  }
  return u;
}

function sendJson(res, status, payload) {
  const text = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text)
  });
  res.end(text);
}

function createProxyServer(opts) {
  const upstream = normalizeUpstream(opts && opts.upstreamOrigin);
  const timeoutMs = Number((opts && opts.timeoutMs) || 120000);
  const transport = upstream.protocol === 'https:' ? https : http;

  const server = http.createServer((req, res) => {
    const rawUrl = req.url || '/';
    if ((rawUrl === '/' || rawUrl === '/_proxy/health') && req.method === 'GET') {
      sendJson(res, 200, { code: 0, data: { status: 'up', upstream: upstream.origin }, message: 'ok' });
      return;
    }

    const headers = {};
    for (const [k, v] of Object.entries(req.headers || {})) {
      if (!HOP_HEADERS.has(k.toLowerCase()) && v !== undefined) {
        headers[k] = v;
      }
    }
    headers.host = upstream.host;
    headers['x-forwarded-host'] = req.headers.host || '';
    headers['x-forwarded-proto'] = 'https';

    const proxyReq = transport.request({
      protocol: upstream.protocol,
      hostname: upstream.hostname,
      port: upstream.port || (upstream.protocol === 'https:' ? 443 : 80),
      method: req.method,
      path: rawUrl,
      headers,
      timeout: timeoutMs
    }, (proxyRes) => {
      const outHeaders = {};
      for (const [k, v] of Object.entries(proxyRes.headers || {})) {
        if (!HOP_HEADERS.has(k.toLowerCase()) && v !== undefined) {
          outHeaders[k] = v;
        }
      }
      res.writeHead(proxyRes.statusCode || 502, outHeaders);
      proxyRes.pipe(res);
    });

    proxyReq.on('timeout', () => {
      proxyReq.destroy(new Error('UPSTREAM_TIMEOUT'));
    });

    proxyReq.on('error', (err) => {
      if (res.headersSent) {
        res.destroy(err);
        return;
      }
      const isTimeout = err && err.message === 'UPSTREAM_TIMEOUT';
      sendJson(res, isTimeout ? 504 : 502, {
        code: isTimeout ? 504 : 502,
        data: null,
        message: isTimeout ? '后端服务响应超时，请稍后重试' : '后端服务暂时不可达，请检查 ECS 是否运行'
      });
    });

    req.on('aborted', () => proxyReq.destroy());
    req.pipe(proxyReq);
  });

  server.keepAliveTimeout = 65000;
  server.headersTimeout = 70000;
  server.requestTimeout = timeoutMs + 10000;
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 80);
  const server = createProxyServer({
    upstreamOrigin: process.env.UPSTREAM_ORIGIN,
    timeoutMs: Number(process.env.UPSTREAM_TIMEOUT || 120000)
  });
  server.listen(port, '0.0.0.0', () => {
    console.log(`[voyage-cloudrun-proxy] listening on :${port} -> ${process.env.UPSTREAM_ORIGIN}`);
  });
}

module.exports = { createProxyServer, normalizeUpstream };
