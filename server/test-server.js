'use strict';
const { once } = require('node:events');

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

// 每套集成测试独立进程、内存 SQLite、随机回环端口，不接触本机已有行程。
async function startTestServer(overrides = {}, liveAmap = false) {
  Object.assign(process.env, {
    NODE_ENV: 'test', PORT: '3000', LOG_REQUESTS: '0', CORS_ORIGINS: '*',
    WX_APPID: '', WX_APPSECRET: '', ...(liveAmap ? {} : { AMAP_KEY: '' }), LLM_API_KEY: '', LLM_TIMEOUT: '3000',
    SHARE_BASE_URL: '', JWT_SECRET: 'local-test', TOKEN_TTL: '3600',
    ...overrides, DB_PATH: ':memory:'
  });
  const server = require('./server');
  if (require('./db').DB_PATH !== ':memory:') throw new Error('测试必须使用内存库');
  server.keepAliveTimeout = 100;
  const base = await listen(server);
  server.unref();
  return base;
}

module.exports = { listen, startTestServer };
