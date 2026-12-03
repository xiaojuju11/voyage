// HTTP 工具 —— 统一响应格式、请求体解析、query 解析
const { AppError } = require('./errors');

function send(res, status, body) {
  const payload = JSON.stringify(body);
  // CORS 头由 server.js 统一设置（支持白名单），这里只写响应内容头。
  // 注意：res.writeHead 传入的对象会与 setHeader 已设置的头合并，同名以这里为准，
  // 所以绝不能在这里再写 Access-Control-* 覆盖白名单配置。
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload)
  });
  res.end(payload);
}

// 业务成功：{ code: 0, data }
function ok(res, data) {
  send(res, 200, { code: 0, data, message: 'ok' });
}

// 业务失败：{ code: 非0, message }
function fail(res, message, status = 200, code = 1) {
  send(res, status, { code, data: null, message });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 1e6) { reject(new AppError('请求体过大', 413)); req.destroy(); }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); }
      catch (_) { reject(AppError.badRequest('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

module.exports = { send, ok, fail, readBody };
